import { Router } from "express";
import { db } from "@workspace/db";
import { getCurrentUser, getOrgId } from "../middlewares/currentUser";
import { vulnerabilitiesTable } from "@workspace/db";
import { eq, and, sql, desc } from "drizzle-orm";
import { describeChange, describeHiddenChange, recordChange } from "../lib/auditLog";

const router = Router();
const MAX_NOTE_LENGTH = 10_000;
function fmt(v: any) { return { ...v, detectedAt: v.detectedAt.toISOString(), patchedAt: v.patchedAt?.toISOString() ?? null }; }

router.get("/vulnerabilities", async (req, res) => {
  try {
    const orgId = getOrgId(req);
    const { severity, status, agentId } = req.query as Record<string, string>;
    const limit = Math.min(Math.max(parseInt(req.query.limit as string) || 50, 1), 200);
    const offset = Math.max(parseInt(req.query.offset as string) || 0, 0);
    const conditions = [eq(vulnerabilitiesTable.organizationId, orgId)];
    if (severity) conditions.push(eq(vulnerabilitiesTable.severity, severity));
    if (status) conditions.push(eq(vulnerabilitiesTable.status, status));
    if (agentId) conditions.push(eq(vulnerabilitiesTable.agentId, agentId));
    const [items, [{ total }]] = await Promise.all([
      db.select().from(vulnerabilitiesTable).where(and(...conditions)).orderBy(desc(vulnerabilitiesTable.cvssScore), desc(vulnerabilitiesTable.id)).limit(limit).offset(offset),
      db.select({ total: sql<number>`count(*)::int` }).from(vulnerabilitiesTable).where(and(...conditions)),
    ]);
    res.json({ items: items.map(fmt), total, offset, limit });
  } catch (err) {
    req.log.error(err);
    res.status(500).json({ error: "Failed to list vulnerabilities" });
  }
});

router.get("/vulnerabilities/stats", async (req, res) => {
  try {
    const orgId = getOrgId(req);
    const [row] = await db.select({
      total: sql<number>`count(*)::int`,
      critical: sql<number>`count(*) filter (where status='open' and severity='critical')::int`,
      high: sql<number>`count(*) filter (where status='open' and severity='high')::int`,
      medium: sql<number>`count(*) filter (where status='open' and severity='medium')::int`,
      low: sql<number>`count(*) filter (where status='open' and severity='low')::int`,
      open: sql<number>`count(*) filter (where status='open')::int`,
      fixed: sql<number>`count(*) filter (where status='fixed')::int`,
      // Unrated vulnerabilities have no score yet
      avgCvss: sql<number>`coalesce(avg(cvss_score) filter (where status='open' and cvss_score > 0), 0)::float`,
    }).from(vulnerabilitiesTable).where(eq(vulnerabilitiesTable.organizationId, orgId));
    res.json({ total: row?.total ?? 0, critical: row?.critical ?? 0, high: row?.high ?? 0, medium: row?.medium ?? 0, low: row?.low ?? 0, open: row?.open ?? 0, fixed: row?.fixed ?? 0, avgCvssScore: Math.round((row?.avgCvss ?? 0) * 10) / 10 });
  } catch (err) {
    req.log.error(err);
    res.status(500).json({ error: "Failed to get vulnerability stats" });
  }
});

router.get("/vulnerabilities/by-asset", async (req, res) => {
  try {
    const orgId = getOrgId(req);
    const rows = await db.select({
      agentId: vulnerabilitiesTable.agentId,
      agentName: vulnerabilitiesTable.agentName,
      total: sql<number>`count(*)::int`,
      critical: sql<number>`count(*) filter (where severity='critical')::int`,
      high: sql<number>`count(*) filter (where severity='high')::int`,
      medium: sql<number>`count(*) filter (where severity='medium')::int`,
      low: sql<number>`count(*) filter (where severity='low')::int`,
    }).from(vulnerabilitiesTable).where(and(eq(vulnerabilitiesTable.organizationId, orgId), eq(vulnerabilitiesTable.status, "open")))
      .groupBy(vulnerabilitiesTable.agentId, vulnerabilitiesTable.agentName)
      .orderBy(desc(sql`count(*)`)).limit(20);
    res.json(rows);
  } catch (err) {
    req.log.error(err);
    res.status(500).json({ error: "Failed to get vulnerabilities by asset" });
  }
});

router.get("/vulnerabilities/:id", async (req, res) => {
  try {
    const [vuln] = await db.select().from(vulnerabilitiesTable).where(and(eq(vulnerabilitiesTable.id, req.params.id), eq(vulnerabilitiesTable.organizationId, getOrgId(req))));
    if (!vuln) { res.status(404).json({ error: "Vulnerability not found" }); return; }
    res.json(fmt(vuln));
  } catch (err) {
    req.log.error(err);
    res.status(500).json({ error: "Failed to get vulnerability" });
  }
});

router.patch("/vulnerabilities/:id", async (req, res) => {
  try {
    const { status, remediationNote } = req.body;
    const updates: any = {};
    if (status !== undefined) {
      if (status !== "open" && status !== "fixed") { res.status(400).json({ error: "Status must be open or fixed" }); return; }
      updates.status = status;
      updates.patchedAt = status === "fixed" ? new Date() : null;
    }
    if (remediationNote !== undefined) {
      const isText = remediationNote === null || typeof remediationNote === "string";
      if (!isText || remediationNote?.length > MAX_NOTE_LENGTH) {
        res.status(400).json({ error: `A note can have up to ${MAX_NOTE_LENGTH.toLocaleString("en")} characters` });
        return;
      }
      updates.remediationNote = remediationNote?.trim() || null;
    }
    const isThisVulnerability = and(eq(vulnerabilitiesTable.id, req.params.id), eq(vulnerabilitiesTable.organizationId, getOrgId(req)));
    const updated = await db.transaction(async (tx) => {
      const [before] = await tx.select().from(vulnerabilitiesTable).where(isThisVulnerability).for("update");
      if (!before) return undefined;
      const [after] = await tx.update(vulnerabilitiesTable).set(updates).where(isThisVulnerability).returning();
      const changes = [
        ...describeChange("the status", before.status, after.status),
        ...describeHiddenChange("the remediation note", before.remediationNote, after.remediationNote),
      ];
      if (changes.length) await recordChange(tx, getCurrentUser(req), { category: "vulnerabilities", message: `changed ${after.cveId} on ${after.agentName}: ${changes.join(", ")}`, targetId: after.id });
      return after;
    });
    if (!updated) { res.status(404).json({ error: "Vulnerability not found" }); return; }
    res.json(fmt(updated));
  } catch (err) {
    req.log.error(err);
    res.status(500).json({ error: "Failed to update vulnerability" });
  }
});

export default router;
