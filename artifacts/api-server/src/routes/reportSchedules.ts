import { db, REPORT_TYPES, reportSchedulesTable, type ReportSchedule } from "@workspace/db";
import { and, eq } from "drizzle-orm";
import { Router, type Request, type Response } from "express";
import { describeChange, recordChange } from "../lib/auditLog";
import { isTimeZone } from "../lib/calendar";
import { DeliveryError } from "../lib/deliveryError";
import { isEmailSetUp, parseRecipients } from "../lib/email";
import { findNextRun } from "../lib/reportSchedule";
import { getCurrentUser, getOrgId, requireRole } from "../middlewares/currentUser";

const router = Router();
const MAX_SCHEDULES = 20;

class InvalidRequestError extends Error {}

const format = ({ organizationId: _, nextAttemptAt: _nextAttemptAt, unsentReportId, nextRunAt, lastRunAt, createdAt, ...schedule }: ReportSchedule) => ({
  ...schedule, isUnsent: unsentReportId !== null, nextRunAt: nextRunAt.toISOString(), lastRunAt: lastRunAt?.toISOString() ?? null, createdAt: createdAt.toISOString(),
});

const isThisSchedule = (req: Request<{ id: string }>) =>
  and(eq(reportSchedulesTable.id, req.params.id), eq(reportSchedulesTable.organizationId, getOrgId(req)));

function readSettings(body: Record<string, unknown>) {
  const { hour, timeZone, recipients, enabled } = body;
  if (hour !== undefined && !(Number.isInteger(hour) && (hour as number) >= 0 && (hour as number) <= 23)) throw new InvalidRequestError("Hour must be between 0 and 23");
  if (timeZone !== undefined && !isTimeZone(timeZone)) throw new InvalidRequestError("Unknown time zone");
  if (enabled !== undefined && typeof enabled !== "boolean") throw new InvalidRequestError("enabled must be true or false");
  const addresses = recipients === undefined ? undefined : parseRecipients(recipients);
  if (addresses?.length && !isEmailSetUp()) throw new InvalidRequestError("Email is not set up on the server, so reports cannot be sent. Leave out the recipients or ask your administrator.");
  return { hour, timeZone, enabled, recipients: addresses } as Partial<Pick<ReportSchedule, "hour" | "timeZone" | "enabled" | "recipients">>;
}

function handleError(err: unknown, req: Request<any>, res: Response, message: string): void {
  if (err instanceof InvalidRequestError || err instanceof DeliveryError) { res.status(400).json({ error: err.message }); return; }
  req.log.error(err);
  res.status(500).json({ error: message });
}

router.get("/email-status", (_req, res) => { res.json({ isSetUp: isEmailSetUp() }); });

router.get("/report-schedules", requireRole("manager"), async (req, res) => {
  try {
    const schedules = await db.select().from(reportSchedulesTable)
      .where(eq(reportSchedulesTable.organizationId, getOrgId(req))).orderBy(reportSchedulesTable.createdAt);
    res.json(schedules.map(format));
  } catch (err) {
    handleError(err, req, res, "Failed to list schedules");
  }
});

router.post("/report-schedules", requireRole("manager"), async (req, res) => {
  try {
    const body = req.body ?? {};
    const { type } = body;
    if (!REPORT_TYPES.includes(type)) throw new InvalidRequestError(`Type must be one of: ${REPORT_TYPES.join(", ")}`);
    const { hour = 7, timeZone = "UTC", enabled = true, recipients = [] } = readSettings(body);
    const organizationId = getOrgId(req);
    if (await db.$count(reportSchedulesTable, eq(reportSchedulesTable.organizationId, organizationId)) >= MAX_SCHEDULES) {
      throw new InvalidRequestError(`You can have up to ${MAX_SCHEDULES} schedules`);
    }
    const nextRunAt = await findNextRun({ type, hour, timeZone });
    const schedule = await db.transaction(async (tx) => {
      const [created] = await tx.insert(reportSchedulesTable).values({ organizationId, type, hour, timeZone, enabled, recipients, nextRunAt }).returning();
      await recordChange(tx, getCurrentUser(req), { category: "reports", message: `scheduled a ${type} report for ${recipients.length ? recipients.join(", ") : "the website only"}`, targetId: created.id });
      return created;
    });
    res.status(201).json(format(schedule));
  } catch (err) {
    handleError(err, req, res, "Failed to create the schedule");
  }
});

router.patch("/report-schedules/:id", requireRole("manager"), async (req: Request<{ id: string }>, res) => {
  try {
    const updates = readSettings(req.body ?? {});
    const updated = await db.transaction(async (tx) => {
      const [before] = await tx.select().from(reportSchedulesTable).where(isThisSchedule(req)).for("update");
      if (!before) return undefined;
      const given = Object.fromEntries(Object.entries(updates).filter(([, value]) => value !== undefined));
      const changed: ReportSchedule = { ...before, ...given };
      const [after] = await tx.update(reportSchedulesTable).set({
        ...given, nextRunAt: await findNextRun(changed),
        // Turned off, or nobody left to send it to
        ...((!changed.enabled || !changed.recipients.length) && { unsentReportId: null }),
        nextAttemptAt: null, lastError: null,
      }).where(isThisSchedule(req)).returning();
      const describeTime = ({ hour, timeZone }: ReportSchedule) => `${hour}:00 ${timeZone}`;
      const changes = [
        ...describeChange("the time", describeTime(before), describeTime(after)),
        ...describeChange("the recipients", before.recipients.join(", ") || null, after.recipients.join(", ") || null),
        ...describeChange("enabled", before.enabled ? "yes" : "no", after.enabled ? "yes" : "no"),
      ];
      if (changes.length) await recordChange(tx, getCurrentUser(req), { category: "reports", message: `changed the schedule of the ${after.type} report: ${changes.join(", ")}`, targetId: after.id });
      return after;
    });
    if (!updated) { res.status(404).json({ error: "Schedule not found" }); return; }
    res.json(format(updated));
  } catch (err) {
    handleError(err, req, res, "Failed to update the schedule");
  }
});

router.delete("/report-schedules/:id", requireRole("manager"), async (req: Request<{ id: string }>, res) => {
  try {
    await db.transaction(async (tx) => {
      const [removed] = await tx.delete(reportSchedulesTable).where(isThisSchedule(req)).returning();
      if (removed) await recordChange(tx, getCurrentUser(req), { category: "reports", message: `removed the schedule of the ${removed.type} report`, targetId: removed.id });
    });
    res.status(204).send();
  } catch (err) {
    handleError(err, req, res, "Failed to delete the schedule");
  }
});

export default router;
