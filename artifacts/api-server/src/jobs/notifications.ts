import { alertsTable, db, incidentsTable, notificationChannelsTable, notificationQueueTable, type NotificationChannel } from "@workspace/db";
import { and, eq, exists, inArray, isNotNull, isNull, lt, lte, or } from "drizzle-orm";
import { decryptCredential } from "../lib/credentials";
import { DeliveryError } from "../lib/deliveryError";
import { PartlyDeliveredError, sendEmail } from "../lib/email";
import { buildNotificationEmail } from "../lib/emailContent";
import { logger } from "../lib/logger";
import { buildNotification, type Notification } from "../lib/notificationMessage";
import { MAX_AGE_MS } from "../lib/notificationQueue";
import { isWebhookType, sendToWebhook } from "../lib/webhook";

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
    throw new DeliveryError("The saved link cannot be read. Enter it again.");
  }
}

export async function sendToChannel(channel: NotificationChannel, notification: Notification): Promise<void> {
  if (channel.type === "email") {
    await sendEmail({ recipients: channel.recipients, ...buildNotificationEmail(notification) });
    return;
  }
  if (!isWebhookType(channel.type)) throw new DeliveryError("SentinelIQ cannot send to this kind of channel.");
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
  let lastError: string | null = null;
  try {
    if (notification.length) await sendToChannel(channel, notification);
  } catch (err) {
    if (!(err instanceof PartlyDeliveredError)) throw err;
    lastError = err.message;
  }

  await db.transaction(async (tx) => {
    await tx.delete(notificationQueueTable).where(inArray(notificationQueueTable.id, pending.map(({ id }) => id)));
    await tx.update(notificationChannelsTable)
      .set({ nextAttemptAt: null, ...(notification.length && { lastSentAt: new Date(), lastError }) })
      .where(eq(notificationChannelsTable.id, channel.id));
  });
}

async function sendOrRetryLater(channel: NotificationChannel): Promise<void> {
  try {
    await sendPending(channel);
  } catch (err) {
    const lastError = err instanceof DeliveryError ? err.message : "Something went wrong in SentinelIQ. The server log says more.";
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
      or(isNotNull(notificationChannelsTable.encryptedUrl), eq(notificationChannelsTable.type, "email")),
      or(isNull(notificationChannelsTable.nextAttemptAt), lte(notificationChannelsTable.nextAttemptAt, new Date())),
      exists(db.select({ id: notificationQueueTable.id }).from(notificationQueueTable).where(eq(notificationQueueTable.channelId, notificationChannelsTable.id))),
    ))
    .returning();
  await Promise.all(due.map(sendOrRetryLater));
}
