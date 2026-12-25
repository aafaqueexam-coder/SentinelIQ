import { Router } from "express";
import { db } from "@workspace/db";
import { getOrgId } from "../middlewares/currentUser";
import { alertsTable, incidentsTable, wazuhAgentsTable, vulnerabilitiesTable, alertAnalysesTable } from "@workspace/db";
import { sql, eq, ne, and, gte, desc } from "drizzle-orm";

const router = Router();
const MAX_TREND_DAYS = 90;

function isTimeZone(name: string): boolean {
  try {
    new Intl.DateTimeFormat("en", { timeZone: name });
    // Offsets such as +02:00 mean the opposite in PostgreSQL
    return /^[A-Za-z]/.test(name);
  } catch {
    return false;
  }
}

/** Calendar dates such as 2026-01-31, oldest first, ending today in the time zone. */
function lastDates(days: number, timeZone: string): string[] {
  const parts = new Intl.DateTimeFormat("en", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
  const part = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  return Array.from({ length: days }, (_, i) =>
    new Date(Date.UTC(part("year"), part("month") - 1, part("day") - (days - 1 - i))).toISOString().slice(0, 10),
  );
}


router.get("/dashboard", async (req, res) => {
  try {
    const orgId = getOrgId(req);

    const [alertCounts, incidentCount, agentCounts, vulnCount] = await Promise.all([
      db.select({
        total: sql<number>`count(*)::int`,
        critical: sql<number>`count(*) filter (where severity = 'critical')::int`,
        high: sql<number>`count(*) filter (where severity = 'high')::int`,
        medium: sql<number>`count(*) filter (where severity = 'medium')::int`,
        low: sql<number>`count(*) filter (where severity = 'low')::int`,
      }).from(alertsTable).where(and(eq(alertsTable.organizationId, orgId), ne(alertsTable.status, "resolved"), eq(alertsTable.falsePositive, false))),
      db.select({ count: sql<number>`count(*)::int` }).from(incidentsTable)
        .where(and(eq(incidentsTable.organizationId, orgId), ne(incidentsTable.status, "resolved"))),
      db.select({
        total: sql<number>`count(*)::int`,
        offline: sql<number>`count(*) filter (where status = 'disconnected')::int`,
      }).from(wazuhAgentsTable).where(eq(wazuhAgentsTable.organizationId, orgId)),
      db.select({ count: sql<number>`count(distinct agent_id)::int` }).from(vulnerabilitiesTable)
        .where(and(eq(vulnerabilitiesTable.organizationId, orgId), eq(vulnerabilitiesTable.status, "open"))),
    ]);

    const ac = alertCounts[0] ?? { total: 0, critical: 0, high: 0, medium: 0, low: 0 };
    res.json({
      totalAlerts: ac.total,
      criticalAlerts: ac.critical,
      highAlerts: ac.high,
      mediumAlerts: ac.medium,
      lowAlerts: ac.low,
      activeIncidents: incidentCount[0]?.count ?? 0,
      vulnerableAssets: vulnCount[0]?.count ?? 0,
      offlineAgents: agentCounts[0]?.offline ?? 0,
      totalAgents: agentCounts[0]?.total ?? 0,
    });
  } catch (err) {
    req.log.error(err);
    res.status(500).json({ error: "Failed to load dashboard" });
  }
});

router.get("/dashboard/threat-trends", async (req, res) => {
  try {
    const orgId = getOrgId(req);
    const days = Math.min(Math.max(parseInt(req.query.days as string) || 7, 1), MAX_TREND_DAYS);
    const timeZone = req.query.timeZone ?? "UTC";
    if (typeof timeZone !== "string" || !isTimeZone(timeZone)) { res.status(400).json({ error: "Unknown time zone" }); return; }
    const dates = lastDates(days, timeZone);

    const rows = await db.select({
      date: sql<string>`(${alertsTable.timestamp} at time zone ${timeZone})::date::text`,
      critical: sql<number>`count(*) filter (where severity = 'critical')::int`,
      high: sql<number>`count(*) filter (where severity = 'high')::int`,
      medium: sql<number>`count(*) filter (where severity = 'medium')::int`,
      low: sql<number>`count(*) filter (where severity = 'low')::int`,
    })
      .from(alertsTable)
      .where(and(eq(alertsTable.organizationId, orgId), gte(alertsTable.timestamp, sql`(${dates[0]}::timestamp at time zone ${timeZone})`)))
      .groupBy(sql`1`);

    // Days without alerts are included, otherwise the chart would hide them
    const byDate = new Map(rows.map((row) => [row.date, row]));
    res.json(dates.map((date) => byDate.get(date) ?? { date, critical: 0, high: 0, medium: 0, low: 0 }));
  } catch (err) {
    req.log.error(err);
    res.status(500).json({ error: "Failed to load threat trends" });
  }
});

router.get("/dashboard/top-threats", async (req, res) => {
  try {
    const orgId = getOrgId(req);

    const [topSystems, topSourceIps, topRules] = await Promise.all([
      db.select({
        name: alertsTable.agentName,
        count: sql<number>`count(*)::int`,
      }).from(alertsTable).where(eq(alertsTable.organizationId, orgId))
        .groupBy(alertsTable.agentName).orderBy(desc(sql`count(*)`)).limit(10),
      db.select({
        name: alertsTable.sourceIp,
        count: sql<number>`count(*)::int`,
      }).from(alertsTable).where(and(eq(alertsTable.organizationId, orgId), sql`source_ip is not null`))
        .groupBy(alertsTable.sourceIp).orderBy(desc(sql`count(*)`)).limit(10),
      db.select({
        name: alertsTable.ruleName,
        count: sql<number>`count(*)::int`,
      }).from(alertsTable).where(eq(alertsTable.organizationId, orgId))
        .groupBy(alertsTable.ruleName).orderBy(desc(sql`count(*)`)).limit(10),
    ]);

    res.json({
      topSystems,
      topSourceIps: topSourceIps.map(r => ({ name: r.name ?? "unknown", count: r.count })),
      topRules,
    });
  } catch (err) {
    req.log.error(err);
    res.status(500).json({ error: "Failed to load top threats" });
  }
});

router.get("/dashboard/recent-activity", async (req, res) => {
  try {
    const orgId = getOrgId(req);
    const rows = await db.select().from(alertsTable)
      .where(eq(alertsTable.organizationId, orgId))
      .orderBy(desc(alertsTable.timestamp))
      .limit(20);

    res.json(rows.map(a => ({
      id: a.id,
      type: "alert",
      message: `${a.ruleName} on ${a.agentName}`,
      timestamp: a.timestamp.toISOString(),
      severity: a.severity,
      agentName: a.agentName,
    })));
  } catch (err) {
    req.log.error(err);
    res.status(500).json({ error: "Failed to load recent activity" });
  }
});

export default router;
