import { alertsTable, db, vulnerabilitiesTable, wazuhAgentsTable, wazuhConnectionsTable, type WazuhConnection } from "@workspace/db";
import { and, eq, inArray, ne, sql } from "drizzle-orm";

const SERIOUS = ["critical", "high"];

export interface SecurityScoreFactor {
  label: string;
  /** How many computers this applies to. */
  computers: number;
  /** Points lost if it applied to every computer. */
  maxPoints: number;
  pointsLost: number;
}

export interface SecurityScore {
  /** null when some of the data it needs was never collected. */
  score: number | null;
  missing: string[];
  /** The last sync failed, so the data may be old. */
  isOutdated: boolean;
  totalComputers: number;
  factors: SecurityScoreFactor[];
}

/** Without all three, a perfect score would only mean that nobody looked. */
function findMissingData(connections: WazuhConnection[]): string[] {
  if (!connections.length) return ["agents", "alerts", "vulnerabilities"];
  const missing: string[] = [];
  if (connections.some((c) => c.agentCount === null)) missing.push("agents");
  if (connections.some((c) => !c.alertsReadUntil)) missing.push("alerts");
  if (connections.some((c) => !c.vulnerabilitiesReadAt)) missing.push("vulnerabilities");
  return missing;
}

/** Splits computers by the worst problem they have, so that each one counts once. */
function countByWorst(rows: { agentId: string; hasCritical: boolean }[], computers: Set<string>) {
  const known = rows.filter(({ agentId }) => computers.has(agentId));
  const critical = known.filter(({ hasCritical }) => hasCritical).length;
  return { critical, high: known.length - critical };
}

/** 100 points, minus a share for every kind of problem that depends on how many computers have it. */
export async function calculateSecurityScore(organizationId: string): Promise<SecurityScore> {
  const connections = await db.select().from(wazuhConnectionsTable).where(eq(wazuhConnectionsTable.organizationId, organizationId));
  const isOutdated = connections.some((connection) => connection.lastSyncStatus === "failed");
  const missing = findMissingData(connections);
  if (missing.length) return { score: null, missing, isOutdated, totalComputers: 0, factors: [] };

  const [agents, alertRows, vulnerabilityRows] = await Promise.all([
    db.select({ id: wazuhAgentsTable.id, status: wazuhAgentsTable.status }).from(wazuhAgentsTable).where(eq(wazuhAgentsTable.organizationId, organizationId)),
    db
      .select({ agentId: alertsTable.agentId, hasCritical: sql<boolean>`bool_or(${alertsTable.severity} = 'critical')` })
      .from(alertsTable)
      .where(and(
        eq(alertsTable.organizationId, organizationId), inArray(alertsTable.severity, SERIOUS),
        ne(alertsTable.status, "resolved"), eq(alertsTable.falsePositive, false),
      ))
      .groupBy(alertsTable.agentId),
    db
      .select({ agentId: vulnerabilitiesTable.agentId, hasCritical: sql<boolean>`bool_or(${vulnerabilitiesTable.severity} = 'critical')` })
      .from(vulnerabilitiesTable)
      .where(and(
        eq(vulnerabilitiesTable.organizationId, organizationId), inArray(vulnerabilitiesTable.severity, SERIOUS),
        eq(vulnerabilitiesTable.status, "open"),
      ))
      .groupBy(vulnerabilitiesTable.agentId),
  ]);

  // The Wazuh server reports as agent 000, which is not in the agent list
  const computers = new Set([...agents.map(({ id }) => id), ...connections.map(({ id }) => `${id}:000`)]);
  const alerts = countByWorst(alertRows, computers);
  const vulnerabilities = countByWorst(vulnerabilityRows, computers);
  const offline = agents.filter(({ status }) => status === "disconnected" || status === "never_connected").length;

  const factors = [
    { label: "Unresolved critical alerts", computers: alerts.critical, maxPoints: 40 },
    { label: "Unresolved high alerts, none critical", computers: alerts.high, maxPoints: 20 },
    { label: "Open critical vulnerabilities", computers: vulnerabilities.critical, maxPoints: 40 },
    { label: "Open high vulnerabilities, none critical", computers: vulnerabilities.high, maxPoints: 20 },
    { label: "Not connected to Wazuh", computers: offline, maxPoints: 20 },
    // Rounded up, so that a single problem in a large network still shows
  ].map((factor) => ({ ...factor, pointsLost: Math.ceil((factor.maxPoints * factor.computers) / computers.size) }));
  const pointsLost = factors.reduce((sum, factor) => sum + factor.pointsLost, 0);
  return { score: Math.max(0, 100 - pointsLost), missing, isOutdated, totalComputers: computers.size, factors };
}
