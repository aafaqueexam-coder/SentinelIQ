import { auditLogTable, db } from "@workspace/db";
import { and, desc, eq, sql } from "drizzle-orm";
import { Router } from "express";
import { AUDIT_CATEGORIES } from "../lib/auditLog";
import { getOrgId, requireOneOfRoles } from "../middlewares/currentUser";

const router = Router();
const MAX_LIMIT = 200;

router.get("/audit-log", requireOneOfRoles("auditor", "admin"), async (req, res) => {
  try {
    const { category } = req.query;
    if (category !== undefined && !AUDIT_CATEGORIES.some((known) => known === category)) {
      res.status(400).json({ error: `Category must be one of: ${AUDIT_CATEGORIES.join(", ")}` });
      return;
    }
    const limit = Math.min(Math.max(parseInt(req.query.limit as string) || 50, 1), MAX_LIMIT);
    const offset = Math.max(parseInt(req.query.offset as string) || 0, 0);
    const matches = and(
      eq(auditLogTable.organizationId, getOrgId(req)),
      category === undefined ? undefined : eq(auditLogTable.category, category as string),
    );
    const [items, [{ total }]] = await Promise.all([
      db.select().from(auditLogTable).where(matches).orderBy(desc(auditLogTable.createdAt), desc(auditLogTable.id)).limit(limit).offset(offset),
      db.select({ total: sql<number>`count(*)::int` }).from(auditLogTable).where(matches),
    ]);
    res.json({
      items: items.map(({ organizationId, ...entry }) => ({ ...entry, createdAt: entry.createdAt.toISOString() })),
      total,
    });
  } catch (err) {
    req.log.error(err);
    res.status(500).json({ error: "Failed to load the activity log" });
  }
});

export default router;
