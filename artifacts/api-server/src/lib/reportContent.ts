import {
  alertRetentionTable, alertsTable, dataRetentionTable, db, incidentsTable, vulnerabilitiesTable, wazuhConnectionsTable,
  type ReportContent, type ReportType,
} from "@workspace/db";
import { and, desc, eq, gte, inArray, isNotNull, lt, max, ne, sql, type SQL } from "drizzle-orm";
import type { PgColumn } from "drizzle-orm/pg-core";
import { FIRST_SYNC_MS } from "../jobs/wazuhAlertSync";
import { addDays, getDatabaseTimeZone, listDates, today } from "./calendar";
import { OLD_DATA } from "./oldData";
import { calculateSecurityScore } from "./securityScore";

const TOP_COUNT = 5;
const MAX_INCIDENTS = 50;
const MAX_VULNERABILITIES = 10;
/** How far behind the collection may be before a report says so. */
const NORMAL_DELAY_MS = 60 * 60 * 1000;

interface Period {
  type: ReportType;
  /** First and last date. */
  from: string;
  to: string;
  timeZone: string;
}

/** The day, the week from Monday to Sunday, or the calendar month that contains the date. */
export function findPeriod(type: ReportType, date: string): Pick<Period, "from" | "to"> {
  const day = new Date(date);
  if (type === "daily") return { from: date, to: date };
  if (type === "weekly") {
    const from = addDays(date, -((day.getUTCDay() + 6) % 7));
    return { from, to: addDays(from, 6) };
  }
  const month = (offset: number, dayOfMonth: number) =>
    new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth() + offset, dayOfMonth)).toISOString().slice(0, 10);
  return { from: month(0, 1), to: month(1, 0) };
}

const count = (condition?: SQL) => (condition ? sql<number>`count(*) filter (where ${condition})::int` : sql<number>`count(*)::int`);

const countSeverities = (severity: PgColumn) => ({
  critical: count(eq(severity, "critical")),
  high: count(eq(severity, "high")),
  medium: count(eq(severity, "medium")),
  low: count(eq(severity, "low")),
});

/** The moments at which these dates begin in the time zone. */
async function findStarts(dates: string[], timeZone: string): Promise<Date[]> {
  return Promise.all(dates.map(async (date) => {
    const { rows } = await db.execute<{ start: number }>(
      sql`select extract(epoch from ${date}::timestamp at time zone ${getDatabaseTimeZone(timeZone)})::float8 as start`,
    );
    return new Date(rows[0].start * 1000);
  }));
}

/** Reasons why alerts between the two moments may be missing. */
async function findGaps(organizationId: string, start: Date, end: Date, timeZone: string): Promise<string[]> {
  const formatDate = (date: Date) => date.toLocaleDateString("en", { dateStyle: "long", timeZone });
  const [connections, [retention]] = await Promise.all([
    db.select().from(wazuhConnectionsTable).where(eq(wazuhConnectionsTable.organizationId, organizationId)),
    db.select().from(alertRetentionTable).where(eq(alertRetentionTable.organizationId, organizationId)),
  ]);
  if (!connections.length) return ["No Wazuh server is connected, so alerts and vulnerabilities may be missing."];

  const gaps: string[] = [];
  if (retention?.alertsDeletedUntil && retention.alertsDeletedUntil >= start) {
    gaps.push(`Old alerts are deleted automatically. Alerts up to ${formatDate(retention.alertsDeletedUntil)} are only counted if they belong to an incident.`);
  }
  for (const { name, createdAt, alertsReadUntil, syncInterval } of connections) {
    const collectedSince = new Date(createdAt.getTime() - FIRST_SYNC_MS);
    const expectedUntil = new Date(Math.min(end.getTime(), Date.now() - NORMAL_DELAY_MS - syncInterval * 1000));
    if (!alertsReadUntil) gaps.push(`No alerts were collected from ${name} yet.`);
    else {
      if (collectedSince > start) gaps.push(`${name} was added on ${formatDate(createdAt)}. Alerts from before ${formatDate(collectedSince)} were not collected.`);
      if (alertsReadUntil < (end <= new Date() ? end : expectedUntil)) {
        gaps.push(`Alerts from ${name} were only collected until ${alertsReadUntil.toLocaleString("en", { dateStyle: "long", timeStyle: "short", timeZone })}.`);
      }
    }
  }
  return gaps;
}

/** Says when old incidents or vulnerabilities from this time were deleted. */
async function findDeletedData(organizationId: string, start: Date, timeZone: string): Promise<string[]> {
  const deleted = await db.select().from(dataRetentionTable).where(and(
    eq(dataRetentionTable.organizationId, organizationId),
    inArray(dataRetentionTable.kind, ["incidents", "vulnerabilities"]),
    gte(dataRetentionTable.deletedUntil, start),
  )).orderBy(dataRetentionTable.kind);
  return deleted.map(({ kind, deletedUntil }) =>
    `Old ${OLD_DATA[kind].plural} are deleted automatically. Those finished before ${deletedUntil!.toLocaleDateString("en", { dateStyle: "long", timeZone })} may be missing.`);
}

async function summarizeAlerts(organizationId: string, period: Period, start: Date, end: Date) {
  const inPeriod = and(eq(alertsTable.organizationId, organizationId), gte(alertsTable.timestamp, start), lt(alertsTable.timestamp, end));
  const [rows, topRules, topComputers, topSourceIps] = await Promise.all([
    db.select({
      date: sql<string>`(${alertsTable.timestamp} at time zone ${getDatabaseTimeZone(period.timeZone)})::date::text`,
      ...countSeverities(alertsTable.severity),
      total: count(),
      falsePositives: count(eq(alertsTable.falsePositive, true)),
      unresolved: count(and(ne(alertsTable.status, "resolved"), eq(alertsTable.falsePositive, false))),
    }).from(alertsTable).where(inPeriod).groupBy(sql`1`),
    db.select({ name: max(alertsTable.ruleName), count: count() })
      .from(alertsTable).where(inPeriod).groupBy(alertsTable.ruleId).orderBy(desc(count()), alertsTable.ruleId).limit(TOP_COUNT),
    db.select({ name: max(alertsTable.agentName), count: count() })
      .from(alertsTable).where(inPeriod).groupBy(alertsTable.agentId).orderBy(desc(count()), alertsTable.agentId).limit(TOP_COUNT),
    db.select({ name: alertsTable.sourceIp, count: count() })
      .from(alertsTable).where(and(inPeriod, isNotNull(alertsTable.sourceIp)))
      .groupBy(alertsTable.sourceIp).orderBy(desc(count()), alertsTable.sourceIp).limit(TOP_COUNT),
  ]);
  const sum = (key: Exclude<keyof (typeof rows)[number], "date">) => rows.reduce((total, row) => total + row[key], 0);
  const byDate = new Map(rows.map(({ date, critical, high, medium, low }) => [date, { date, critical, high, medium, low }]));
  const lastDate = [period.to, today(period.timeZone)].sort()[0];
  const withName = (top: { name: string | null; count: number }[]) => top.map((row) => ({ name: row.name ?? "", count: row.count }));
  return {
    // Added up from the days, so the numbers in one report always agree
    total: sum("total"),
    critical: sum("critical"), high: sum("high"), medium: sum("medium"), low: sum("low"),
    falsePositives: sum("falsePositives"),
    unresolved: sum("unresolved"),
    perDay: listDates(period.from, lastDate).map((date) => byDate.get(date) ?? { date, critical: 0, high: 0, medium: 0, low: 0 }),
    topRules: withName(topRules),
    topComputers: withName(topComputers),
    topSourceIps: withName(topSourceIps),
  };
}

async function summarizeIncidents(organizationId: string, start: Date, end: Date) {
  const ofOrganization = eq(incidentsTable.organizationId, organizationId);
  const wasOpened = and(gte(incidentsTable.createdAt, start), lt(incidentsTable.createdAt, end))!;
  const [[counts], list] = await Promise.all([
    db.select({
      opened: count(wasOpened),
      resolved: count(and(eq(incidentsTable.status, "resolved"), gte(incidentsTable.resolvedAt, start), lt(incidentsTable.resolvedAt, end))),
      activeNow: count(ne(incidentsTable.status, "resolved")),
    }).from(incidentsTable).where(ofOrganization),
    db.select({
      title: incidentsTable.title, priority: incidentsTable.priority, status: incidentsTable.status,
      assigneeName: incidentsTable.assigneeName, createdAt: incidentsTable.createdAt,
    }).from(incidentsTable).where(and(ofOrganization, wasOpened)).orderBy(desc(incidentsTable.createdAt)).limit(MAX_INCIDENTS),
  ]);
  return { ...counts, list: list.map((incident) => ({ ...incident, createdAt: incident.createdAt.toISOString() })) };
}

async function summarizeVulnerabilities(organizationId: string, start: Date, end: Date) {
  const ofOrganization = eq(vulnerabilitiesTable.organizationId, organizationId);
  const isOpen = eq(vulnerabilitiesTable.status, "open");
  const score = max(vulnerabilitiesTable.cvssScore);
  const [[counts], [openNow], worst] = await Promise.all([
    db.select({
      detected: count(and(gte(vulnerabilitiesTable.detectedAt, start), lt(vulnerabilitiesTable.detectedAt, end))),
      fixed: count(and(eq(vulnerabilitiesTable.status, "fixed"), gte(vulnerabilitiesTable.patchedAt, start), lt(vulnerabilitiesTable.patchedAt, end))),
    }).from(vulnerabilitiesTable).where(ofOrganization),
    db.select(countSeverities(vulnerabilitiesTable.severity)).from(vulnerabilitiesTable).where(and(ofOrganization, isOpen)),
    db.select({
      cveId: vulnerabilitiesTable.cveId, cvssScore: score,
      computers: sql<number>`count(distinct ${vulnerabilitiesTable.agentId})::int`,
    }).from(vulnerabilitiesTable).where(and(ofOrganization, isOpen))
      .groupBy(vulnerabilitiesTable.cveId)
      .orderBy(desc(score), desc(sql`count(distinct ${vulnerabilitiesTable.agentId})`), vulnerabilitiesTable.cveId)
      .limit(MAX_VULNERABILITIES),
  ]);
  return { ...counts, openNow, worstOpen: worst.map((row) => ({ ...row, cvssScore: row.cvssScore ?? 0 })) };
}

/** Everything a report shows. It is saved with the report, because alerts can be deleted and statuses change later. */
export async function buildReportContent(organizationId: string, period: Period): Promise<ReportContent> {
  const { type, from, to, timeZone } = period;
  const previous = findPeriod(type, addDays(from, -1));
  const [previousStart, start, end] = await findStarts([previous.from, from, addDays(to, 1)], timeZone);
  const isFinished = end <= new Date();

  const [alerts, incidents, vulnerabilities, score, gaps, gapsWithPrevious, deletedData, [before]] = await Promise.all([
    summarizeAlerts(organizationId, period, start, end),
    summarizeIncidents(organizationId, start, end),
    summarizeVulnerabilities(organizationId, start, end),
    calculateSecurityScore(organizationId),
    findGaps(organizationId, start, end, timeZone),
    findGaps(organizationId, previousStart, end, timeZone),
    findDeletedData(organizationId, start, timeZone),
    db.select({ total: count() }).from(alertsTable)
      .where(and(eq(alertsTable.organizationId, organizationId), gte(alertsTable.timestamp, previousStart), lt(alertsTable.timestamp, start))),
  ]);
  return {
    from, to, timeZone, isFinished, gaps: [...gaps, ...deletedData],
    // A comparison with missing alerts would show a change that never happened
    alerts: { ...alerts, previousTotal: isFinished && !gapsWithPrevious.length ? before.total : null },
    incidents,
    vulnerabilities,
    securityScore: score.score,
  };
}
