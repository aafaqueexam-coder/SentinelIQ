import { db, wazuhAgentsTable, wazuhConnectionsTable, type WazuhConnection } from "@workspace/db";
import { and, eq, isNull, lt, or, sql } from "drizzle-orm";
import { decryptCredential, EncryptionKeyMissingError } from "../lib/credentials";
import { logger } from "../lib/logger";
import { fetchWazuhAgents, type WazuhApiAgent } from "../lib/wazuhClient";
import { WazuhError, type WazuhServer } from "../lib/wazuhHttp";
import { deleteOrphanedCompliance, syncCompliance } from "./wazuhComplianceSync";
import { syncAlerts } from "./wazuhAlertSync";
import { isVulnerabilityReadDue, syncVulnerabilities } from "./wazuhVulnerabilitySync";

const INSERT_BATCH = 500;

export interface SyncResult {
  success: boolean;
  agentsSynced: number;
  alertsSynced: number;
  vulnerabilitiesSynced: number;
  message: string;
}

function decryptPassword(encrypted: string): string {
  try {
    return decryptCredential(encrypted);
  } catch (error) {
    throw new WazuhError(
      error instanceof EncryptionKeyMissingError
        ? "Set CREDENTIALS_ENCRYPTION_KEY on the server to use this connection."
        : "The saved password cannot be read. Edit the connection and enter it again.",
    );
  }
}

export function getApiServer(connection: WazuhConnection): WazuhServer {
  return {
    url: connection.apiUrl,
    username: connection.username,
    password: decryptPassword(connection.encryptedPassword),
    caCertificate: connection.caCertificate,
  };
}

/** null when no indexer is set up, which means only agents are collected. */
export function getIndexerServer(connection: WazuhConnection): WazuhServer | null {
  if (!connection.indexerUrl || !connection.indexerUsername || !connection.encryptedIndexerPassword) return null;
  return {
    url: connection.indexerUrl,
    username: connection.indexerUsername,
    password: decryptPassword(connection.encryptedIndexerPassword),
    caCertificate: connection.indexerCaCertificate,
  };
}

export function describeWazuhError(error: unknown): string {
  return error instanceof WazuhError ? error.message : "Something went wrong. Check the server logs.";
}

export interface SyncProblem {
  part: "Agents" | "Alerts" | "Vulnerabilities" | "Compliance";
  reason: string;
}

/** Names parts with the same problem together, such as alerts and vulnerabilities when the indexer is down. */
export function describeProblems(problems: SyncProblem[]): string {
  const reasons = [...new Set(problems.map(({ reason }) => reason))];
  return reasons
    .map((reason) => `${problems.filter((problem) => problem.reason === reason).map(({ part }) => part).join(", ")}: ${reason}`)
    .join(" ");
}

function toRow(connection: WazuhConnection, agent: WazuhApiAgent, syncedAt: Date) {
  const lastKeepAlive = agent.lastKeepAlive ? new Date(agent.lastKeepAlive) : null;
  return {
    // Wazuh numbers agents 001, 002… on every server, so the number alone is not unique here
    id: `${connection.id}:${agent.id}`,
    organizationId: connection.organizationId,
    connectionId: connection.id,
    name: agent.name,
    status: agent.status ?? "disconnected",
    os: [agent.os?.name, agent.os?.version].filter(Boolean).join(" ") || "Unknown",
    ip: agent.ip ?? "Unknown",
    version: agent.version?.replace(/^Wazuh v?/, "") ?? "Unknown",
    groups: agent.group ?? [],
    lastKeepAlive: lastKeepAlive && !Number.isNaN(lastKeepAlive.getTime()) ? lastKeepAlive : null,
    updatedAt: syncedAt,
  };
}

async function saveAgents(connection: WazuhConnection, agents: WazuhApiAgent[], syncedAt: Date): Promise<void> {
  const rows = agents.map((agent) => toRow(connection, agent, syncedAt));
  await db.transaction(async (tx) => {
    // Locks the connection, and stops if it was removed or pointed at another server meanwhile
    const [current] = await tx
      .select({ apiUrl: wazuhConnectionsTable.apiUrl })
      .from(wazuhConnectionsTable)
      .where(eq(wazuhConnectionsTable.id, connection.id))
      .for("update");
    if (current?.apiUrl !== connection.apiUrl) throw new WazuhError("The connection was changed during the sync. Try again.");

    for (let i = 0; i < rows.length; i += INSERT_BATCH) {
      await tx
        .insert(wazuhAgentsTable)
        .values(rows.slice(i, i + INSERT_BATCH))
        .onConflictDoUpdate({
          target: wazuhAgentsTable.id,
          set: {
            name: sql`excluded.name`,
            status: sql`excluded.status`,
            os: sql`excluded.os`,
            ip: sql`excluded.ip`,
            version: sql`excluded.version`,
            groups: sql`excluded.groups`,
            lastKeepAlive: sql`excluded.last_keep_alive`,
            updatedAt: sql`excluded.updated_at`,
          },
        });
    }
    // Agents not seen this time no longer exist in Wazuh
    await tx
      .delete(wazuhAgentsTable)
      .where(and(eq(wazuhAgentsTable.connectionId, connection.id), lt(wazuhAgentsTable.updatedAt, syncedAt)));
    await deleteOrphanedCompliance(tx, connection.organizationId);
    await tx
      .update(wazuhConnectionsTable)
      .set({ agentCount: rows.length })
      .where(eq(wazuhConnectionsTable.id, connection.id));
  });
}

function count(amount: number, noun: string, plural = `${noun}s`): string {
  return `${amount} ${amount === 1 ? noun : plural}`;
}

async function runSync(connection: WazuhConnection, isManual: boolean): Promise<SyncResult> {
  const startedAt = new Date();
  const done: string[] = [];
  const problems: SyncProblem[] = [];
  let agentsSynced = 0;
  let alertsSynced = 0;
  let vulnerabilitiesSynced = 0;
  const reportFailure = (error: unknown, part: SyncProblem["part"]) => {
    const reason = describeWazuhError(error);
    problems.push({ part, reason });
    if (error instanceof WazuhError) logger.warn({ connectionId: connection.id, part, reason }, "Wazuh sync failed");
    else logger.error({ err: error, connectionId: connection.id, part }, "Wazuh sync failed");
  };

  // Independent of each other: a problem with one does not stop the other. What was collected before is kept.
  try {
    const agents = await fetchWazuhAgents(getApiServer(connection));
    await saveAgents(connection, agents, startedAt);
    agentsSynced = agents.length;
    done.push(`${count(agentsSynced, "agent")} updated.`);
  } catch (error) {
    reportFailure(error, "Agents");
  }
  try {
    const indexer = getIndexerServer(connection);
    if (indexer) {
      const { added, hasMore } = await syncAlerts(connection, indexer);
      alertsSynced = added;
      done.push(`${count(added, "new alert")}.${hasMore ? " More will follow in the next sync." : ""}`);
    }
  } catch (error) {
    reportFailure(error, "Alerts");
  }
  try {
    const indexer = getIndexerServer(connection);
    if (indexer && (isManual || isVulnerabilityReadDue(connection))) {
      const result = await syncVulnerabilities(connection, indexer);
      vulnerabilitiesSynced = result?.open ?? 0;
      done.push(
        result
          ? `${count(result.open, "open vulnerability", "open vulnerabilities")}, ${result.fixed} fixed since the last check.`
          : "The indexer has no vulnerability data. It needs Wazuh 4.8 or later.",
      );
    }
  } catch (error) {
    reportFailure(error, "Vulnerabilities");
  }

  try {
    const { checked, remaining } = await syncCompliance(connection, getApiServer(connection));
    if (checked) done.push(`Configuration checks of ${count(checked, "computer")} read.${remaining ? " More will follow in the next sync." : ""}`);
  } catch (error) {
    reportFailure(error, "Compliance");
  }

  const success = problems.length === 0;
  const problemText = describeProblems(problems);
  await db
    .update(wazuhConnectionsTable)
    .set({
      status: success ? "connected" : "error",
      lastSyncAt: startedAt,
      lastSyncStatus: success ? "success" : "failed",
      lastSyncError: success ? null : problemText,
    })
    .where(eq(wazuhConnectionsTable.id, connection.id));
  return { success, agentsSynced, alertsSynced, vulnerabilitiesSynced, message: [problemText, ...done].filter(Boolean).join(" ") };
}

const running = new Map<string, Promise<SyncResult>>();

/** Syncs one connection. A second call while it runs waits for the same result. Manual syncs always read vulnerabilities. */
export function syncConnection(connection: WazuhConnection, { isManual }: { isManual: boolean }): Promise<SyncResult> {
  const existing = running.get(connection.id);
  if (existing) return existing;
  const sync = runSync(connection, isManual).finally(() => running.delete(connection.id));
  running.set(connection.id, sync);
  return sync;
}

/** Syncs every connection whose interval has passed, at most once a minute each. */
export async function syncDueConnections(): Promise<void> {
  const interval = sql`make_interval(secs => greatest(${wazuhConnectionsTable.syncInterval}, 60))`;
  const due = await db
    .select()
    .from(wazuhConnectionsTable)
    .where(or(isNull(wazuhConnectionsTable.lastSyncAt), sql`${wazuhConnectionsTable.lastSyncAt} <= now() - ${interval}`));
  await Promise.allSettled(due.map((connection) => syncConnection(connection, { isManual: false })));
}
