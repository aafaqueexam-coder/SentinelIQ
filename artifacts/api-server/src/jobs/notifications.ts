import { alertsTable, db, incidentsTable, notificationChannelsTable, notificationQueueTable, type NotificationChannel } from "@workspace/db";
import { and, eq, exists, inArray, isNotNull, isNull, lt, lte, or } from "drizzle-orm";
import { decryptCredential } from "../lib/credentials";
import { logger } from "../lib/logger";
import { buildNotification } from "../lib/notificationMessage";
import { MAX_AGE_MS } from "../lib/notificationQueue";
import { isChannelType, sendToWebhook, WebhookError } from "../lib/webhook";

/** Longer than sending can take. Afterwards another server may try. */
const CLAIM_MS = 2 * 60 * 1000;
const RETRY_MS = 10 * 60 * 1000;
/** The rest is sent a minute later. */
const BATCH_SIZE = 5_000;

const inFuture = (ms: number) => new Date(Date.now() + ms);

function readLink({ encryptedUrl }: NotificationChannel): string {
  try {
    return decryptCredential(encryptedUrl ?? "");
  } catch {
    throw new WebhookError("The saved link cannot be read. Enter it again.");
  }
}

export async function sendToChannel(channel: NotificationChannel, notification: Parameters<typeof sendToWebhook>[2]): Promise<void> {
  if (!isChannelType(channel.type)) throw new WebhookError("SentinelIQ cannot send to this kind of channel.");
  await sendToWebhook(channel.type, readLink(channel), notification);
}

async function sendPending(channel: NotificationChannel): Promise<void> {
  const pending = await db
    .select({ id: notificationQueueTable.id, alert: alertsTable, incident: incidentsTable })
    .from(notificationQueueTable)
    .leftJoin(alertsTable, eq(alertsTable.id, notificationQueueTable.alertId))
    .leftJoin(incidentsTable, eq(incidentsTable.id, notificationQueueTable.incidentId))
    .where(eq(notificationQueueTable.channelId, channel.id))
    .orderBy(notificationQueueTable.createdAt)
    .limit(BATCH_SIZE);
  // Someone may have dealt with it while the service could not be reached
  const alerts = pending.flatMap(({ alert }) => (alert && alert.status !== "resolved" && !alert.falsePositive ? [alert] : []));
  const incidents = pending.flatMap(({ incident }) => (incident && incident.status !== "resolved" ? [incident] : []));
  const notification = buildNotification(alerts, incidents);
  if (notification.length) await sendToChannel(channel, notification);

  await db.transaction(async (tx) => {
    await tx.delete(notificationQueueTable).where(inArray(notificationQueueTable.id, pending.map(({ id }) => id)));
    await tx.update(notificationChannelsTable)
      .set({ nextAttemptAt: null, ...(notification.length && { lastSentAt: new Date(), lastError: null }) })
      .where(eq(notificationChannelsTable.id, channel.id));
  });
}

async function sendOrRetryLater(channel: NotificationChannel): Promise<void> {
  try {
    await sendPending(channel);
  } catch (err) {
    const lastError = err instanceof WebhookError ? err.message : "Something went wrong in SentinelIQ. The server log says more.";
    logger.warn({ err, channelId: channel.id }, "Sending a notification failed");
    await db.update(notificationChannelsTable).set({ lastError, nextAttemptAt: inFuture(RETRY_MS) }).where(eq(notificationChannelsTable.id, channel.id));
  }
}

/** Sends what is waiting, as one message per channel. */
export async function sendDueNotifications(): Promise<void> {
  await db.delete(notificationQueueTable).where(lt(notificationQueueTable.createdAt, new Date(Date.now() - MAX_AGE_MS)));
  // Setting the next attempt first makes sure that only one server sends
  const due = await db
    .update(notificationChannelsTable)
    .set({ nextAttemptAt: inFuture(CLAIM_MS) })
    .where(and(
      eq(notificationChannelsTable.enabled, true),
      isNotNull(notificationChannelsTable.encryptedUrl),
      or(isNull(notificationChannelsTable.nextAttemptAt), lte(notificationChannelsTable.nextAttemptAt, new Date())),
      exists(db.select({ id: notificationQueueTable.id }).from(notificationQueueTable).where(eq(notificationQueueTable.channelId, notificationChannelsTable.id))),
    ))
    .returning();
  await Promise.all(due.map(sendOrRetryLater));
}
