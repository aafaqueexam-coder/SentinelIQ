import { db, wazuhAgentsTable, wazuhConnectionsTable, type WazuhConnection } from "@workspace/db";
import { and, eq, isNull, lt, or, sql } from "drizzle-orm";
import { decryptCredential, EncryptionKeyMissingError } from "../lib/credentials";
import { logger } from "../lib/logger";
import { fetchWazuhAgents, WazuhError, type WazuhApiAgent, type WazuhCredentials } from "../lib/wazuhClient";

const INSERT_BATCH = 500;

export interface AgentSyncResult {
  success: boolean;
  agentsSynced: number;
  message: string;
}

export function getCredentials(connection: WazuhConnection): WazuhCredentials {
  let password: string;
  try {
    password = decryptCredential(connection.encryptedPassword);
  } catch (error) {
    throw new WazuhError(
      error instanceof EncryptionKeyMissingError
        ? "Set CREDENTIALS_ENCRYPTION_KEY on the server to use this connection."
        : "The saved password cannot be read. Edit the connection and enter it again.",
    );
  }
  return { apiUrl: connection.apiUrl, username: connection.username, password, caCertificate: connection.caCertificate };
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
      .set({ status: "connected", lastSyncAt: syncedAt, lastSyncStatus: "success", lastSyncError: null, agentCount: rows.length })
      .where(eq(wazuhConnectionsTable.id, connection.id));
  });
}

async function runSync(connection: WazuhConnection): Promise<AgentSyncResult> {
  const startedAt = new Date();
  try {
    const agents = await fetchWazuhAgents(getCredentials(connection));
    await saveAgents(connection, agents, startedAt);
    return { success: true, agentsSynced: agents.length, message: `${agents.length} ${agents.length === 1 ? "agent" : "agents"} updated.` };
  } catch (error) {
    const message = describeWazuhError(error);
    if (error instanceof WazuhError) logger.warn({ connectionId: connection.id, reason: message }, "Wazuh sync failed");
    else logger.error({ err: error, connectionId: connection.id }, "Wazuh sync failed");
    // Agents from the last good sync are kept
    await db
      .update(wazuhConnectionsTable)
      .set({ status: "error", lastSyncAt: startedAt, lastSyncStatus: "failed", lastSyncError: message })
      .where(eq(wazuhConnectionsTable.id, connection.id));
    return { success: false, agentsSynced: 0, message };
  }
}

const running = new Map<string, Promise<AgentSyncResult>>();

/** Syncs one connection. A second call while it runs waits for the same result. */
export function syncConnection(connection: WazuhConnection): Promise<AgentSyncResult> {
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
