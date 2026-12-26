import { alertRetentionTable, alertsTable, db, type AlertRetention } from "@workspace/db";
import { and, eq, isNotNull, lt, sql } from "drizzle-orm";
import { Router } from "express";
import { expiredAlerts, nextRun } from "../jobs/alertRetention";
import { describeChange, recordChange } from "../lib/auditLog";
import { getCurrentUser, getOrgId, requireRole } from "../middlewares/currentUser";

const router = Router();
/** Rule tuning looks at the last 30 days. */
const MIN_DAYS = 30;
const MAX_DAYS = 3650;
const DAYS_ERROR = `Days must be a whole number from ${MIN_DAYS} to ${MAX_DAYS}`;

const isValid = (days: unknown): days is number =>
  typeof days === "number" && Number.isInteger(days) && days >= MIN_DAYS && days <= MAX_DAYS;

const formatDays = (days?: number | null) => (days ? `${days} days` : "forever");

const format = (settings?: AlertRetention) => ({
  alertDays: settings?.alertDays ?? null,
  nextRunAt: settings?.nextRunAt?.toISOString() ?? null,
  lastRunAt: settings?.lastRunAt?.toISOString() ?? null,
  lastDeletedCount: settings?.lastDeletedCount ?? null,
});

router.get("/alert-retention", requireRole("admin"), async (req, res) => {
  try {
    const [settings] = await db.select().from(alertRetentionTable).where(eq(alertRetentionTable.organizationId, getOrgId(req)));
    res.json(format(settings));
  } catch (err) {
    req.log.error(err);
    res.status(500).json({ error: "Failed to load how long alerts are kept" });
  }
});

router.put("/alert-retention", requireRole("admin"), async (req, res) => {
  try {
    const alertDays = req.body?.alertDays;
    if (alertDays !== null && !isValid(alertDays)) { res.status(400).json({ error: DAYS_ERROR }); return; }
    const organizationId = getOrgId(req);
    const changes = { alertDays, nextRunAt: alertDays === null ? null : nextRun() };
    const saved = await db.transaction(async (tx) => {
      const [before] = await tx.select().from(alertRetentionTable).where(eq(alertRetentionTable.organizationId, organizationId)).for("update");
      const [after] = await tx.insert(alertRetentionTable).values({ organizationId, ...changes })
        .onConflictDoUpdate({ target: alertRetentionTable.organizationId, set: { ...changes, updatedAt: new Date() } })
        .returning();
      const change = describeChange("how long alerts are kept", formatDays(before?.alertDays), formatDays(alertDays));
      if (change.length) await recordChange(tx, getCurrentUser(req), { category: "settings", message: `changed ${change[0]}` });
      return after;
    });
    res.json(format(saved));
  } catch (err) {
    req.log.error(err);
    res.status(500).json({ error: "Failed to save how long alerts are kept" });
  }
});

router.get("/alert-retention/preview", requireRole("admin"), async (req, res) => {
  try {
    const days = Number(req.query.days);
    if (!isValid(days)) { res.status(400).json({ error: DAYS_ERROR }); return; }
    const organizationId = getOrgId(req);
    const [[expired], [linked]] = await Promise.all([
      db.select({
        deleted: sql<number>`count(*)::int`,
        unresolvedSerious: sql<number>`count(*) filter (where status <> 'resolved' and not false_positive and severity in ('critical', 'high'))::int`,
      }).from(alertsTable).where(expiredAlerts(organizationId, days)),
      db.select({ kept: sql<number>`count(*)::int` }).from(alertsTable).where(and(
        eq(alertsTable.organizationId, organizationId),
        lt(alertsTable.timestamp, new Date(Date.now() - days * 24 * 60 * 60 * 1000)),
        isNotNull(alertsTable.incidentId),
      )),
    ]);
    res.json({ ...expired, keptForIncidents: linked.kept });
  } catch (err) {
    req.log.error(err);
    res.status(500).json({ error: "Failed to count old alerts" });
  }
});

export default router;
