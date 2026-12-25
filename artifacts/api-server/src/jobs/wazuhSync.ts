import { db, wazuhAgentsTable, wazuhConnectionsTable, type WazuhConnection } from "@workspace/db";
import { and, eq, isNull, lt, or, sql } from "drizzle-orm";
import { decryptCredential, EncryptionKeyMissingError } from "../lib/credentials";
import { logger } from "../lib/logger";
import { fetchWazuhAgents, type WazuhApiAgent } from "../lib/wazuhClient";
import { WazuhError, type WazuhServer } from "../lib/wazuhHttp";
import { syncAlerts } from "./wazuhAlertSync";

const INSERT_BATCH = 500;

export interface SyncResult {
  success: boolean;
  agentsSynced: number;
  alertsSynced: number;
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

/** null when no indexer is set up, which means alerts are not collected. */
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
    await tx
      .update(wazuhConnectionsTable)
      .set({ agentCount: rows.length })
      .where(eq(wazuhConnectionsTable.id, connection.id));
  });
}

function count(amount: number, noun: string): string {
  return `${amount} ${amount === 1 ? noun : `${noun}s`}`;
}

async function runSync(connection: WazuhConnection): Promise<SyncResult> {
  const startedAt = new Date();
  const done: string[] = [];
  const problems: string[] = [];
  let agentsSynced = 0;
  let alertsSynced = 0;
  const reportFailure = (error: unknown, part: "Agents" | "Alerts") => {
    const reason = describeWazuhError(error);
    problems.push(`${part}: ${reason}`);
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

  const success = problems.length === 0;
  await db
    .update(wazuhConnectionsTable)
    .set({
      status: success ? "connected" : "error",
      lastSyncAt: startedAt,
      lastSyncStatus: success ? "success" : "failed",
      lastSyncError: success ? null : problems.join(" "),
    })
    .where(eq(wazuhConnectionsTable.id, connection.id));
  return { success, agentsSynced, alertsSynced, message: [...problems, ...done].join(" ") };
}

const running = new Map<string, Promise<SyncResult>>();

/** Syncs one connection. A second call while it runs waits for the same result. */
export function syncConnection(connection: WazuhConnection): Promise<SyncResult> {
  const existing = running.get(connection.id);
  if (existing) return existing;
  const sync = runSync(connection).finally(() => running.delete(connection.id));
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
  await Promise.allSettled(due.map(syncConnection));
}
