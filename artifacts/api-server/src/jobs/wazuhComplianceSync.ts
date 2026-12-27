import {
  complianceChecksTable, complianceResultsTable, complianceScansTable, db, wazuhAgentsTable, wazuhConnectionsTable, type CheckResult, type WazuhConnection,
} from "@workspace/db";
import { and, asc, eq, inArray, isNull, lt, ne, notExists, or, sql } from "drizzle-orm";
import { readFrameworks } from "../lib/complianceFrameworks";
import { logger } from "../lib/logger";
import { fetchPolicyChecks, fetchPolicyScans, signIn, WazuhAgentError, type WazuhCheck, type WazuhPolicyScan } from "../lib/wazuhClient";
import { WazuhError, type WazuhServer } from "../lib/wazuhHttp";
import { cleanText } from "../lib/wazuhText";

/** Wazuh checks computers twice a day unless it is set up differently. */
const READ_INTERVAL_MS = 6 * 60 * 60 * 1000;
/** Wazuh accepts 300 requests a minute by default, and each computer takes a few. */
const AGENTS_PER_SYNC = 50;
const INSERT_BATCH = 500;

const RESULTS: Record<string, CheckResult> = { passed: "passed", failed: "failed", "not applicable": "not_applicable" };

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
interface Agent { id: string }

const toDate = (value?: string) => (value && !Number.isNaN(Date.parse(value)) ? new Date(value) : null);
const toCount = (value: unknown) => (typeof value === "number" && value > 0 ? Math.round(value) : 0);
const getVersion = (scan: WazuhPolicyScan) => `${scan.hash_file ?? ""}|${scan.end_scan ?? ""}|${scan.pass ?? ""}|${scan.fail ?? ""}`.replaceAll("\0", "");

/** Removes results of computers that are gone, and checks that nobody has a result for. */
export async function deleteOrphanedCompliance(tx: Transaction, organizationId: string): Promise<void> {
  const agent = (id: typeof complianceScansTable.agentId | typeof complianceResultsTable.agentId) =>
    tx.select({ id: wazuhAgentsTable.id }).from(wazuhAgentsTable).where(eq(wazuhAgentsTable.id, id));
  await tx.delete(complianceResultsTable).where(and(eq(complianceResultsTable.organizationId, organizationId), notExists(agent(complianceResultsTable.agentId))));
  await tx.delete(complianceScansTable).where(and(eq(complianceScansTable.organizationId, organizationId), notExists(agent(complianceScansTable.agentId))));
  await tx.delete(complianceChecksTable).where(and(
    eq(complianceChecksTable.organizationId, organizationId),
    notExists(tx.select({ id: complianceResultsTable.id }).from(complianceResultsTable).where(eq(complianceResultsTable.checkId, complianceChecksTable.id))),
  ));
}

async function savePolicy(tx: Transaction, connection: WazuhConnection, agent: Agent, scan: WazuhPolicyScan, checks: WazuhCheck[]): Promise<void> {
  const { organizationId } = connection;
  const policyId = cleanText(scan.policy_id) ?? "";
  const scanId = `${agent.id}:${policyId}`;
  const values = {
    policyName: cleanText(scan.name) ?? policyId, passed: toCount(scan.pass), failed: toCount(scan.fail), scannedAt: toDate(scan.end_scan), version: getVersion(scan),
  };
  await tx.insert(complianceScansTable).values({ id: scanId, organizationId, agentId: agent.id, ...values })
    .onConflictDoUpdate({ target: complianceScansTable.id, set: values });
  await tx.delete(complianceResultsTable).where(eq(complianceResultsTable.scanId, scanId));

  // One statement cannot save the same check twice. Always in the same order, so that two syncs cannot block each other
  const unique = [...new Map(checks.map((check) => [check.id, check])).values()].sort((a, b) => a.id - b.id);
  const toCheckId = (check: WazuhCheck) => `${connection.id}:${policyId}:${check.id}`;
  for (let i = 0; i < unique.length; i += INSERT_BATCH) {
    const batch = unique.slice(i, i + INSERT_BATCH);
    await tx.insert(complianceChecksTable).values(batch.map((check) => ({
      id: toCheckId(check), organizationId, connectionId: connection.id, title: cleanText(check.title) ?? `Check ${check.id}`,
      description: cleanText(check.description), rationale: cleanText(check.rationale), remediation: cleanText(check.remediation),
      frameworks: readFrameworks(check.compliance),
    }))).onConflictDoUpdate({
      target: complianceChecksTable.id,
      set: {
        title: sql`excluded.title`, description: sql`excluded.description`, rationale: sql`excluded.rationale`,
        remediation: sql`excluded.remediation`, frameworks: sql`excluded.frameworks`,
      },
    });
    const results = batch.flatMap((check) => {
      const result = RESULTS[check.result ?? ""];
      return result ? [{ organizationId, scanId, checkId: toCheckId(check), agentId: agent.id, result }] : [];
    });
    if (results.length) await tx.insert(complianceResultsTable).values(results);
  }
}

async function syncAgent(connection: WazuhConnection, server: WazuhServer, authorization: string, agent: Agent): Promise<void> {
  const agentNumber = agent.id.slice(connection.id.length + 1);
  const [scans, known] = await Promise.all([
    fetchPolicyScans(server, authorization, agentNumber),
    db.select().from(complianceScansTable).where(eq(complianceScansTable.agentId, agent.id)),
  ]);
  const changed: { scan: WazuhPolicyScan; checks: WazuhCheck[] }[] = [];
  for (const scan of scans) {
    // Wazuh lists a policy without a result while it checks a computer for the first time
    if (!scan.policy_id || known.some(({ id, version }) => id === `${agent.id}:${scan.policy_id}` && version === getVersion(scan))) continue;
    changed.push({ scan, checks: await fetchPolicyChecks(server, authorization, agentNumber, scan.policy_id) });
  }
  const current = scans.map(({ policy_id }) => `${agent.id}:${policy_id}`);
  const gone = known.map(({ id }) => id).filter((id) => !current.includes(id));
  await db.transaction(async (tx) => {
    const [current] = await tx.select({ apiUrl: wazuhConnectionsTable.apiUrl }).from(wazuhConnectionsTable)
      .where(eq(wazuhConnectionsTable.id, connection.id)).for("update");
    if (current?.apiUrl !== connection.apiUrl) throw new WazuhError("The connection was changed during the sync. Try again.");
    // Removed while its results were being read
    const [stillThere] = await tx.update(wazuhAgentsTable).set({ complianceReadAt: new Date() }).where(eq(wazuhAgentsTable.id, agent.id)).returning({ id: wazuhAgentsTable.id });
    if (!stillThere) return;
    if (gone.length) {
      await tx.delete(complianceResultsTable).where(inArray(complianceResultsTable.scanId, gone));
      await tx.delete(complianceScansTable).where(inArray(complianceScansTable.id, gone));
    }
    for (const { scan, checks } of changed) await savePolicy(tx, connection, agent, scan, checks);
  });
}

/** Reads the configuration checks of the computers whose results are oldest here. */
export async function syncCompliance(connection: WazuhConnection, server: WazuhServer): Promise<{ checked: number; remaining: number }> {
  const isDue = and(
    eq(wazuhAgentsTable.connectionId, connection.id),
    ne(wazuhAgentsTable.status, "never_connected"),
    or(isNull(wazuhAgentsTable.complianceReadAt), lt(wazuhAgentsTable.complianceReadAt, new Date(Date.now() - READ_INTERVAL_MS))),
  );
  const agents = await db.select({ id: wazuhAgentsTable.id }).from(wazuhAgentsTable)
    .where(isDue).orderBy(sql`${asc(wazuhAgentsTable.complianceReadAt)} nulls first`, wazuhAgentsTable.id).limit(AGENTS_PER_SYNC);
  if (!agents.length) return { checked: 0, remaining: 0 };

  const authorization = await signIn(server);
  let checked = 0;
  for (const agent of agents) {
    try {
      await syncAgent(connection, server, authorization, agent);
      checked++;
    } catch (err) {
      if (!(err instanceof WazuhAgentError)) throw err;
      logger.warn({ agentId: agent.id, reason: err.message }, "Could not read the configuration checks of a computer");
      // It must not hold up the others. Its earlier results are kept.
      await db.update(wazuhAgentsTable).set({ complianceReadAt: new Date() }).where(eq(wazuhAgentsTable.id, agent.id));
    }
  }
  return { checked, remaining: await db.$count(wazuhAgentsTable, isDue) };
}
