import { notificationChannelsTable, notificationQueueTable, type Alert, type db, type Incident, type NotificationChannel } from "@workspace/db";
import { and, eq, isNotNull, or } from "drizzle-orm";

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** Older news is not worth a message. Also keeps the first sync from announcing a week of alerts. */
export const MAX_AGE_MS = 24 * 60 * 60 * 1000;

const SEVERITIES: Record<NonNullable<NotificationChannel["alertMinSeverity"]>, string[]> = {
  critical: ["critical"],
  high: ["critical", "high"],
};

function findChannels(tx: Transaction, organizationId: string) {
  return tx.select().from(notificationChannelsTable).where(and(
    eq(notificationChannelsTable.organizationId, organizationId),
    eq(notificationChannelsTable.enabled, true),
    or(isNotNull(notificationChannelsTable.encryptedUrl), eq(notificationChannelsTable.type, "email")),
  ));
}

/** Runs in the transaction that saves the alerts, so none is forgotten when the server stops. */
export async function queueAlerts(tx: Transaction, organizationId: string, alerts: Pick<Alert, "id" | "severity" | "timestamp">[]): Promise<void> {
  const recent = alerts.filter(({ severity, timestamp }) => SEVERITIES.high.includes(severity) && timestamp.getTime() > Date.now() - MAX_AGE_MS);
  if (!recent.length) return;
  const rows = (await findChannels(tx, organizationId)).flatMap(({ id: channelId, alertMinSeverity }) => {
    const wanted = alertMinSeverity ? SEVERITIES[alertMinSeverity] : [];
    return recent.filter(({ severity }) => wanted.includes(severity)).map((alert) => ({ channelId, alertId: alert.id }));
  });
  if (rows.length) await tx.insert(notificationQueueTable).values(rows);
}

export async function queueIncident(tx: Transaction, { id: incidentId, organizationId }: Pick<Incident, "id" | "organizationId">): Promise<void> {
  const channels = (await findChannels(tx, organizationId)).filter(({ sendsIncidents }) => sendsIncidents);
  if (channels.length) await tx.insert(notificationQueueTable).values(channels.map(({ id: channelId }) => ({ channelId, incidentId })));
}
