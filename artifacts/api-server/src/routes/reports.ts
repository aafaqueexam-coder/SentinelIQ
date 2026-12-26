import { Router } from "express";
import { db } from "@workspace/db";
import { getCurrentUser, getOrgId, requireRole } from "../middlewares/currentUser";
import { REPORT_TYPES, reportsTable } from "@workspace/db";
import { eq, and, desc, getTableColumns } from "drizzle-orm";
import { recordChange } from "../lib/auditLog";
import { isTimeZone, today } from "../lib/calendar";
import { buildReportContent, findPeriod } from "../lib/reportContent";

const router = Router();
// The list would be large with the content of every report
const { content: _content, ...summaryColumns } = getTableColumns(reportsTable);

function isDate(value: unknown): value is string {
  return typeof value === "string" && /^2\d{3}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value))
    // February 30 would become a date in March
    && new Date(value).toISOString().startsWith(value);
}

function fmt(r: any) { return { ...r, createdAt: r.createdAt.toISOString(), generatedAt: r.generatedAt?.toISOString() ?? null }; }

router.get("/reports", async (req, res) => {
  try {
    const orgId = getOrgId(req);
    const reports = await db.select(summaryColumns).from(reportsTable).where(eq(reportsTable.organizationId, orgId)).orderBy(desc(reportsTable.createdAt));
    res.json(reports.map(fmt));
  } catch (err) {
    req.log.error(err);
    res.status(500).json({ error: "Failed to list reports" });
  }
});

router.post("/reports", async (req, res) => {
  try {
    const orgId = getOrgId(req);
    const { type, period: date, timeZone = "UTC" } = req.body ?? {};
    if (!REPORT_TYPES.includes(type)) { res.status(400).json({ error: `Type must be one of: ${REPORT_TYPES.join(", ")}` }); return; }
    if (!isDate(date)) { res.status(400).json({ error: "Period must be a date such as 2026-01-31" }); return; }
    if (!isTimeZone(timeZone)) { res.status(400).json({ error: "Unknown time zone" }); return; }
    const { from, to } = findPeriod(type, date);
    if (from > today(timeZone)) { res.status(400).json({ error: "This period has not started yet" }); return; }

    const content = await buildReportContent(orgId, { type, from, to, timeZone });
    const report = await db.transaction(async (tx) => {
      const [created] = await tx.insert(reportsTable)
        .values({ organizationId: orgId, type, period: from, status: "ready", content, generatedAt: new Date() })
        .returning(summaryColumns);
      await recordChange(tx, getCurrentUser(req), { category: "reports", message: `created the ${created.type} report for ${created.period}`, targetId: created.id });
      return created;
    });
    res.status(201).json(fmt(report));
  } catch (err) {
    req.log.error(err);
    res.status(500).json({ error: "Failed to generate report" });
  }
});

router.get("/reports/:id", async (req, res) => {
  try {
    const [report] = await db.select().from(reportsTable).where(and(eq(reportsTable.id, req.params.id), eq(reportsTable.organizationId, getOrgId(req))));
    if (!report) { res.status(404).json({ error: "Report not found" }); return; }
    res.json(fmt(report));
  } catch (err) {
    req.log.error(err);
    res.status(500).json({ error: "Failed to get report" });
  }
});

router.delete("/reports/:id", requireRole("manager"), async (req, res) => {
  try {
    await db.transaction(async (tx) => {
      const [removed] = await tx.delete(reportsTable).where(and(eq(reportsTable.id, req.params.id), eq(reportsTable.organizationId, getOrgId(req)))).returning();
      if (removed) await recordChange(tx, getCurrentUser(req), { category: "reports", message: `deleted the ${removed.type} report for ${removed.period}`, targetId: removed.id });
    });
    res.status(204).send();
  } catch (err) {
    req.log.error(err);
    res.status(500).json({ error: "Failed to delete report" });
  }
});

export default router;
