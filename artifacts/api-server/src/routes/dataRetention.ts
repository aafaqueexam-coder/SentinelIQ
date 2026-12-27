import { DATA_KINDS, dataRetentionTable, db, type DataKind, type DataRetention } from "@workspace/db";
import { and, eq } from "drizzle-orm";
import { Router, type Request, type Response } from "express";
import { nextRun } from "../jobs/alertRetention";
import { describeChange, recordChange } from "../lib/auditLog";
import { countExpired, OLD_DATA } from "../lib/oldData";
import { getCurrentUser, getOrgId, requireRole } from "../middlewares/currentUser";

const router = Router();
const MAX_DAYS = 3650;

const isKind = (value: unknown): value is DataKind => DATA_KINDS.some((kind) => kind === value);
const formatDays = (days?: number | null) => (days ? `${days} days` : "forever");

const format = (kind: DataKind, settings?: DataRetention) => ({
  kind,
  days: settings?.days ?? null,
  minDays: OLD_DATA[kind].minDays,
  nextRunAt: settings?.nextRunAt?.toISOString() ?? null,
  lastRunAt: settings?.lastRunAt?.toISOString() ?? null,
  lastDeletedCount: settings?.lastDeletedCount ?? null,
});

/** Answers the request itself when the days are not allowed for this kind. */
function isValid(kind: DataKind, days: unknown, res: Response): days is number {
  const { minDays } = OLD_DATA[kind];
  if (typeof days === "number" && Number.isInteger(days) && days >= minDays && days <= MAX_DAYS) return true;
  res.status(400).json({ error: `Days must be a whole number from ${minDays} to ${MAX_DAYS}` });
  return false;
}

router.get("/data-retention", requireRole("admin"), async (req, res) => {
  try {
    const saved = await db.select().from(dataRetentionTable).where(eq(dataRetentionTable.organizationId, getOrgId(req)));
    res.json(DATA_KINDS.map((kind) => format(kind, saved.find((settings) => settings.kind === kind))));
  } catch (err) {
    req.log.error(err);
    res.status(500).json({ error: "Failed to load how long data is kept" });
  }
});

router.put("/data-retention/:kind", requireRole("admin"), async (req: Request<{ kind: string }>, res) => {
  try {
    const { kind } = req.params;
    if (!isKind(kind)) { res.status(404).json({ error: "Unknown kind of data" }); return; }
    const days = req.body?.days;
    if (days !== null && !isValid(kind, days, res)) return;
    const organizationId = getOrgId(req);
    const changes = { days, nextRunAt: days === null ? null : nextRun() };
    const saved = await db.transaction(async (tx) => {
      const [before] = await tx.select().from(dataRetentionTable)
        .where(and(eq(dataRetentionTable.organizationId, organizationId), eq(dataRetentionTable.kind, kind))).for("update");
      const [after] = await tx.insert(dataRetentionTable).values({ organizationId, kind, ...changes })
        .onConflictDoUpdate({ target: [dataRetentionTable.organizationId, dataRetentionTable.kind], set: { ...changes, updatedAt: new Date() } })
        .returning();
      const change = describeChange(`how long ${OLD_DATA[kind].plural} are kept`, formatDays(before?.days), formatDays(days));
      if (change.length) await recordChange(tx, getCurrentUser(req), { category: "settings", message: `changed ${change[0]}` });
      return after;
    });
    res.json(format(kind, saved));
  } catch (err) {
    req.log.error(err);
    res.status(500).json({ error: "Failed to save how long data is kept" });
  }
});

router.get("/data-retention/:kind/preview/:days", requireRole("admin"), async (req: Request<{ kind: string; days: string }>, res) => {
  try {
    const { kind } = req.params;
    if (!isKind(kind)) { res.status(404).json({ error: "Unknown kind of data" }); return; }
    const days = Number(req.params.days);
    if (!isValid(kind, days, res)) return;
    res.json({ deleted: await countExpired(kind, getOrgId(req), days) });
  } catch (err) {
    req.log.error(err);
    res.status(500).json({ error: "Failed to count old data" });
  }
});

export default router;
