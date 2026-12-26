import { alertsTable, db, wazuhConnectionsTable, type WazuhConnection } from "@workspace/db";
import { eq } from "drizzle-orm";
import { queueAlerts } from "../lib/notificationQueue";
import type { WazuhServer } from "../lib/wazuhHttp";
import { readAlerts, type WazuhAlertHit } from "../lib/wazuhIndexer";
import { cleanText } from "../lib/wazuhText";
import { lockIndexerConnection } from "./lockConnection";

/** How far back the first sync looks. */
export const FIRST_SYNC_MS = 7 * 24 * 60 * 60 * 1000;
/** Alerts can reach the indexer late, so the most recent period is read again every time. */
const OVERLAP_MS = 15 * 60 * 1000;
/** Keeps one sync short. The next one continues where this one stopped. */
const MAX_PAGES = 40;
const MAX_LOG_LENGTH = 10_000;

export interface AlertSyncResult {
  added: number;
  hasMore: boolean;
}

/** Same levels as the Wazuh dashboard. */
function toSeverity(level: number): string {
  if (level >= 15) return "critical";
  if (level >= 12) return "high";
  if (level >= 7) return "medium";
  return "low";
}

/** Some fields hold one value or a list of them. */
function first(value: unknown): string | null {
  return cleanText(Array.isArray(value) ? value[0] : value);
}

function toRow(connection: WazuhConnection, { _id, _source: alert }: WazuhAlertHit) {
  const level = Number(alert.rule?.level) || 0;
  const description = cleanText(alert.rule?.description) ?? "No description";
  const sourceIp = first(alert.data?.srcip) ?? first(alert.data?.win?.eventdata?.ipAddress) ?? first(alert.data?.aws?.sourceIPAddress);
  return {
    // Does not depend on the connection, so adding a removed connection again creates no duplicates
    id: `${connection.organizationId}:${_id}`,
    organizationId: connection.organizationId,
    connectionId: connection.id,
    ruleId: cleanText(alert.rule?.id) ?? "unknown",
    ruleName: description,
    ruleLevel: level,
    severity: toSeverity(level),
    description,
    agentId: `${connection.id}:${cleanText(alert.agent?.id) ?? "unknown"}`,
    agentName: cleanText(alert.agent?.name) ?? "Unknown",
    agentIp: cleanText(alert.agent?.ip),
    // Windows writes "-" when there is no address
    sourceIp: sourceIp === "-" ? null : sourceIp,
    mitreTactic: first(alert.rule?.mitre?.tactic),
    mitreTechnique: first(alert.rule?.mitre?.technique),
    mitreTechniqueId: first(alert.rule?.mitre?.id),
    rawLog: cleanText(alert.full_log)?.slice(0, MAX_LOG_LENGTH) ?? null,
    timestamp: new Date(alert.timestamp ?? NaN),
  };
}

/** Saves one page and remembers how far reading got. Returns how many alerts were new. */
async function savePage(connection: WazuhConnection, hits: WazuhAlertHit[], settledBefore: Date): Promise<number> {
  const rows = hits.map((hit) => toRow(connection, hit)).filter((row) => !Number.isNaN(row.timestamp.getTime()));
  const newest = rows.at(-1)?.timestamp;
  if (!newest) return 0;

  return db.transaction(async (tx) => {
    await lockIndexerConnection(tx, connection);
    // Known alerts are left alone, which keeps their status and incident
    const added = await tx.insert(alertsTable).values(rows).onConflictDoNothing()
      .returning({ id: alertsTable.id, severity: alertsTable.severity, timestamp: alertsTable.timestamp });
    await queueAlerts(tx, connection.organizationId, added);
    await tx
      .update(wazuhConnectionsTable)
      .set({ alertsReadUntil: newest < settledBefore ? newest : settledBefore })
      .where(eq(wazuhConnectionsTable.id, connection.id));
    return added.length;
  });
}

/** Remembers that there was nothing to read. */
async function markAsRead(connection: WazuhConnection, until: Date): Promise<void> {
  await db.transaction(async (tx) => {
    await lockIndexerConnection(tx, connection);
    await tx.update(wazuhConnectionsTable).set({ alertsReadUntil: until }).where(eq(wazuhConnectionsTable.id, connection.id));
  });
}

/** Copies new alerts from the Wazuh indexer. Progress is kept after every page. */
export async function syncAlerts(connection: WazuhConnection, server: WazuhServer): Promise<AlertSyncResult> {
  const startedAt = Date.now();
  const since = connection.alertsReadUntil ?? new Date(startedAt - FIRST_SYNC_MS);
  const settledBefore = new Date(startedAt - OVERLAP_MS);
  let added = 0;
  let pages = 0;
  for await (const hits of readAlerts(server, since, connection.alertMinLevel)) {
    if (pages === MAX_PAGES) return { added, hasMore: true };
    added += await savePage(connection, hits, settledBefore);
    pages++;
  }
  if (pages === 0) await markAsRead(connection, settledBefore);
  return { added, hasMore: false };
}
