import { complianceChecksTable, complianceResultsTable, complianceScansTable, db, wazuhAgentsTable } from "@workspace/db";
import { and, count, countDistinct, desc, eq, max, sql } from "drizzle-orm";
import { Router } from "express";
import { getFrameworkName } from "../lib/complianceFrameworks";
import { getOrgId } from "../middlewares/currentUser";

const router = Router();
const MAX_PAGE_SIZE = 100;
const MAX_COMPUTERS = 50;

const countResult = (result: string) => sql<number>`count(*) filter (where ${complianceResultsTable.result} = ${result})::int`;

/** How often each check passed and failed, over all computers. */
const countPerCheck = (organizationId: string) => db.$with("per_check").as(
  db.select({
    checkId: complianceResultsTable.checkId,
    passed: countResult("passed").as("passed"), failed: countResult("failed").as("failed"), notApplicable: countResult("not_applicable").as("not_applicable"),
  }).from(complianceResultsTable).where(eq(complianceResultsTable.organizationId, organizationId)).groupBy(complianceResultsTable.checkId),
);

router.get("/compliance", async (req, res) => {
  try {
    const organizationId = getOrgId(req);
    const perCheck = countPerCheck(organizationId);
    const framework = sql<string>`entry->>'framework'`;
    const [frameworks, [computers], [scans]] = await Promise.all([
      db.with(perCheck).select({
        id: framework,
        checks: sql<number>`count(*) filter (where ${perCheck.passed} + ${perCheck.failed} > 0)::int`,
        failedChecks: sql<number>`count(*) filter (where ${perCheck.failed} > 0)::int`,
        passed: sql<number>`sum(${perCheck.passed})::int`, failed: sql<number>`sum(${perCheck.failed})::int`, notApplicable: sql<number>`sum(${perCheck.notApplicable})::int`,
      }).from(perCheck).innerJoin(complianceChecksTable, eq(complianceChecksTable.id, perCheck.checkId))
        .innerJoin(sql`jsonb_array_elements(${complianceChecksTable.frameworks}) as entry`, sql`true`)
        .groupBy(framework),
      db.select({ total: count() }).from(wazuhAgentsTable).where(eq(wazuhAgentsTable.organizationId, organizationId)),
      db.select({ checked: countDistinct(complianceScansTable.agentId), oldest: sql<string | null>`min(${complianceScansTable.scannedAt})`, latest: max(complianceScansTable.scannedAt) })
        .from(complianceScansTable).where(eq(complianceScansTable.organizationId, organizationId)),
    ]);
    res.json({
      computers: computers.total,
      checkedComputers: scans.checked,
      oldestScanAt: scans.oldest ? new Date(scans.oldest).toISOString() : null,
      latestScanAt: scans.latest?.toISOString() ?? null,
      frameworks: frameworks.map((row) => ({ ...row, name: getFrameworkName(row.id) })).sort((a, b) => a.name.localeCompare(b.name, "en", { numeric: true })),
    });
  } catch (err) {
    req.log.error(err);
    res.status(500).json({ error: "Failed to load compliance results" });
  }
});

/** Checks that failed on at least one computer, most affected computers first. */
router.get("/compliance/failed-checks", async (req, res) => {
  try {
    const organizationId = getOrgId(req);
    const limit = Math.min(Math.max(parseInt(req.query.limit as string) || 25, 1), MAX_PAGE_SIZE);
    const offset = Math.max(parseInt(req.query.offset as string) || 0, 0);
    const framework = typeof req.query.framework === "string" ? req.query.framework : "";
    const perCheck = countPerCheck(organizationId);
    const condition = and(
      sql`${perCheck.failed} > 0`,
      framework ? sql`${complianceChecksTable.frameworks} @> ${JSON.stringify([{ framework }])}::jsonb` : undefined,
    );
    const [rows, [{ total }]] = await Promise.all([
      db.with(perCheck).select({ check: complianceChecksTable, passed: perCheck.passed, failed: perCheck.failed })
        .from(perCheck).innerJoin(complianceChecksTable, eq(complianceChecksTable.id, perCheck.checkId))
        .where(condition).orderBy(desc(perCheck.failed), complianceChecksTable.title, complianceChecksTable.id).limit(limit).offset(offset),
      db.with(perCheck).select({ total: count() }).from(perCheck).innerJoin(complianceChecksTable, eq(complianceChecksTable.id, perCheck.checkId)).where(condition),
    ]);
    res.json({
      total,
      items: rows.map(({ check: { id, title, frameworks }, passed, failed }) => ({
        id, title, passed, failed, requirements: frameworks.map((f) => ({ framework: getFrameworkName(f.framework), requirements: f.requirements })),
      })),
    });
  } catch (err) {
    req.log.error(err);
    res.status(500).json({ error: "Failed to list failed checks" });
  }
});

router.get("/compliance/checks/:id", async (req, res) => {
  try {
    const organizationId = getOrgId(req);
    const [check] = await db.select().from(complianceChecksTable)
      .where(and(eq(complianceChecksTable.id, req.params.id), eq(complianceChecksTable.organizationId, organizationId)));
    if (!check) { res.status(404).json({ error: "Check not found" }); return; }
    const failedHere = and(eq(complianceResultsTable.checkId, check.id), eq(complianceResultsTable.organizationId, organizationId), eq(complianceResultsTable.result, "failed"));
    const [computers, failed] = await Promise.all([
      db.select({ name: wazuhAgentsTable.name }).from(complianceResultsTable)
        .innerJoin(wazuhAgentsTable, eq(wazuhAgentsTable.id, complianceResultsTable.agentId))
        .where(failedHere).orderBy(wazuhAgentsTable.name).limit(MAX_COMPUTERS),
      db.$count(complianceResultsTable, failedHere),
    ]);
    const { id, title, description, rationale, remediation } = check;
    res.json({ id, title, description, rationale, remediation, failed, failedComputers: computers.map(({ name }) => name) });
  } catch (err) {
    req.log.error(err);
    res.status(500).json({ error: "Failed to load the check" });
  }
});

export default router;
