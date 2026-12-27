import { ALERT_MIN_SEVERITIES, CHANNEL_TYPES, db, notificationChannelsTable, notificationQueueTable, type NotificationChannel } from "@workspace/db";
import { and, eq } from "drizzle-orm";
import { Router, type Request, type Response } from "express";
import { sendToChannel } from "../jobs/notifications";
import { describeChange, describeHiddenChange, quote, recordChange } from "../lib/auditLog";
import { encryptCredential, EncryptionKeyMissingError } from "../lib/credentials";
import { DeliveryError } from "../lib/deliveryError";
import { isEmailSetUp, parseRecipients } from "../lib/email";
import { TEST_NOTIFICATION } from "../lib/notificationMessage";
import { isWebhookType, parseWebhookUrl } from "../lib/webhook";
import { getCurrentUser, getOrgId, requireRole } from "../middlewares/currentUser";

const router = Router();
const MAX_NAME_LENGTH = 100;

class InvalidRequestError extends Error {}

/** The link works like a password, so it never leaves the server. */
const format = (channel: NotificationChannel) => ({
  id: channel.id,
  name: channel.name,
  type: channel.type,
  enabled: channel.enabled,
  hasUrl: channel.encryptedUrl !== null,
  recipients: channel.recipients,
  alertMinSeverity: channel.alertMinSeverity,
  sendsIncidents: channel.sendsIncidents,
  lastSentAt: channel.lastSentAt?.toISOString() ?? null,
  lastError: channel.lastError,
  createdAt: channel.createdAt.toISOString(),
});

const isThisChannel = (req: Request<{ id: string }>) =>
  and(eq(notificationChannelsTable.id, req.params.id), eq(notificationChannelsTable.organizationId, getOrgId(req)));

function readName(value: unknown): string {
  const name = typeof value === "string" ? value.trim() : "";
  if (!name || name.length > MAX_NAME_LENGTH) throw new InvalidRequestError(`A name needs between 1 and ${MAX_NAME_LENGTH} characters`);
  return name;
}

/** Checks the settings that can be left out. */
function readOptions(body: Record<string, unknown>) {
  const { enabled, sendsIncidents, alertMinSeverity } = body;
  for (const [field, value] of Object.entries({ enabled, sendsIncidents })) {
    if (value !== undefined && typeof value !== "boolean") throw new InvalidRequestError(`${field} must be true or false`);
  }
  if (alertMinSeverity !== undefined && alertMinSeverity !== null && !(ALERT_MIN_SEVERITIES as readonly unknown[]).includes(alertMinSeverity)) {
    throw new InvalidRequestError(`alertMinSeverity must be empty or one of: ${ALERT_MIN_SEVERITIES.join(", ")}`);
  }
  return { enabled, sendsIncidents, alertMinSeverity } as Partial<Pick<NotificationChannel, "enabled" | "sendsIncidents" | "alertMinSeverity">>;
}

/** Where a channel sends to: a webhook link or email addresses. */
function readTarget(type: string, { url, recipients }: Record<string, unknown>) {
  if (type === "email") {
    if (!isEmailSetUp()) throw new InvalidRequestError("Email is not set up on the server. Ask your administrator to set SMTP_HOST and EMAIL_FROM.");
    const addresses = parseRecipients(recipients);
    if (!addresses.length) throw new InvalidRequestError("Enter at least one email address");
    return { recipients: addresses };
  }
  if (!isWebhookType(type)) throw new InvalidRequestError(`Type must be one of: ${CHANNEL_TYPES.join(", ")}`);
  return { encryptedUrl: encryptCredential(parseWebhookUrl(type, url)), config: {} };
}

function handleError(err: unknown, req: Request<any>, res: Response, message: string): void {
  if (err instanceof InvalidRequestError || err instanceof DeliveryError) { res.status(400).json({ error: err.message }); return; }
  if (err instanceof EncryptionKeyMissingError) {
    res.status(503).json({ error: "Set CREDENTIALS_ENCRYPTION_KEY on the server before saving webhook links" });
    return;
  }
  req.log.error(err);
  res.status(500).json({ error: message });
}

router.get("/notification-channels", requireRole("manager"), async (req, res) => {
  try {
    const channels = await db.select().from(notificationChannelsTable)
      .where(eq(notificationChannelsTable.organizationId, getOrgId(req))).orderBy(notificationChannelsTable.createdAt);
    res.json(channels.map(format));
  } catch (err) {
    handleError(err, req, res, "Failed to list channels");
  }
});

router.post("/notification-channels", requireRole("manager"), async (req, res) => {
  try {
    const body = req.body ?? {};
    const { type } = body;
    const values = { organizationId: getOrgId(req), type, name: readName(body.name), ...readOptions(body), ...readTarget(type, body) };
    const channel = await db.transaction(async (tx) => {
      const [created] = await tx.insert(notificationChannelsTable).values(values).returning();
      await recordChange(tx, getCurrentUser(req), { category: "notifications", message: `added the ${created.type} channel ${quote(created.name)}`, targetId: created.id });
      return created;
    });
    res.status(201).json(format(channel));
  } catch (err) {
    handleError(err, req, res, "Failed to create channel");
  }
});

const yesOrNo = (value: boolean) => (value ? "yes" : "no");
const describeSeverity = (severity: NotificationChannel["alertMinSeverity"]) => ({ critical: "critical", high: "critical and high", none: "none" })[severity ?? "none"];

router.patch("/notification-channels/:id", requireRole("manager"), async (req: Request<{ id: string }>, res) => {
  try {
    const body = req.body ?? {};
    const updates = { ...readOptions(body), ...(body.name !== undefined && { name: readName(body.name) }) };
    const updated = await db.transaction(async (tx) => {
      const [before] = await tx.select().from(notificationChannelsTable).where(isThisChannel(req)).for("update");
      if (!before) return undefined;
      const newTarget = body[before.type === "email" ? "recipients" : "url"] !== undefined
        ? { ...readTarget(before.type, body), lastError: null, nextAttemptAt: null }
        : {};
      const [after] = await tx.update(notificationChannelsTable).set({ ...updates, ...newTarget, updatedAt: new Date() }).where(isThisChannel(req)).returning();
      // Otherwise turning it on again would send old news
      if (!after.enabled) await tx.delete(notificationQueueTable).where(eq(notificationQueueTable.channelId, after.id));
      const changes = [
        ...describeChange("the name", before.name, after.name),
        ...describeChange("enabled", yesOrNo(before.enabled), yesOrNo(after.enabled)),
        ...describeChange("alerts", describeSeverity(before.alertMinSeverity), describeSeverity(after.alertMinSeverity)),
        ...describeChange("incidents", yesOrNo(before.sendsIncidents), yesOrNo(after.sendsIncidents)),
        ...describeChange("the recipients", before.recipients.join(", ") || null, after.recipients.join(", ") || null),
        ...describeHiddenChange("the link", before.encryptedUrl, after.encryptedUrl),
      ];
      if (changes.length) await recordChange(tx, getCurrentUser(req), { category: "notifications", message: `changed the channel ${quote(before.name)}: ${changes.join(", ")}`, targetId: before.id });
      return after;
    });
    if (!updated) { res.status(404).json({ error: "Channel not found" }); return; }
    res.json(format(updated));
  } catch (err) {
    handleError(err, req, res, "Failed to update channel");
  }
});

router.delete("/notification-channels/:id", requireRole("manager"), async (req: Request<{ id: string }>, res) => {
  try {
    await db.transaction(async (tx) => {
      const [removed] = await tx.delete(notificationChannelsTable).where(isThisChannel(req)).returning();
      if (!removed) return;
      await tx.delete(notificationQueueTable).where(eq(notificationQueueTable.channelId, removed.id));
      await recordChange(tx, getCurrentUser(req), { category: "notifications", message: `removed the ${removed.type} channel ${quote(removed.name)}`, targetId: removed.id });
    });
    res.status(204).send();
  } catch (err) {
    handleError(err, req, res, "Failed to delete channel");
  }
});

router.post("/notification-channels/:id/test", requireRole("manager"), async (req: Request<{ id: string }>, res) => {
  try {
    const [channel] = await db.select().from(notificationChannelsTable).where(isThisChannel(req));
    if (!channel) { res.status(404).json({ error: "Channel not found" }); return; }
    if (!channel.encryptedUrl && channel.type !== "email") { res.json({ success: false, message: "Enter a webhook link first." }); return; }
    const startedAt = Date.now();
    try {
      await sendToChannel(channel, TEST_NOTIFICATION);
    } catch (err) {
      if (!(err instanceof DeliveryError)) throw err;
      res.json({ success: false, message: err.message });
      return;
    }
    // It works again, so waiting messages can go out right away
    await db.update(notificationChannelsTable).set({ lastError: null, nextAttemptAt: null }).where(isThisChannel(req));
    // Teams accepts a message before it knows whether it can post it
    res.json({ success: true, message: channel.type === "email" ? "Sent. Check that the email arrived, also in the spam folder." : "Sent. Check that the message arrived in your channel.", latencyMs: Date.now() - startedAt });
  } catch (err) {
    handleError(err, req, res, "Failed to test the channel");
  }
});

export default router;
