import { alertsTable, db, incidentsTable, vulnerabilitiesTable, wazuhAgentsTable } from "@workspace/db";
import { and, count, desc, eq, gte, ilike, inArray, lte, ne, or, sql, type SQL } from "drizzle-orm";
import type { PgColumn } from "drizzle-orm/pg-core";
import { z } from "zod/v4";
import type { Tool } from "./ai";

const MAX_ROWS = 20;
const MAX_TEXT_LENGTH = 300;
const SEVERITIES = ["critical", "high", "medium", "low"] as const;

const text = z.string().max(200);
const severities = z.array(z.enum(SEVERITIES)).optional();
const limit = z.number().int().min(1).max(MAX_ROWS).default(10).describe("Most rows to return. The total is always given");
const from = z.iso.datetime({ offset: true }).optional().describe("Earliest time, such as 2026-01-31T00:00:00Z");
const to = z.iso.datetime({ offset: true }).optional().describe("Latest time");

const contains = (column: PgColumn, value: string) => ilike(column, `%${value.replace(/[\\%_]/g, "\\$&")}%`);
const containsAny = (columns: PgColumn[], value?: string) => value ? or(...columns.map((column) => contains(column, value))) : undefined;
const shorten = (value: string | null) => value && value.length > MAX_TEXT_LENGTH ? `${value.slice(0, MAX_TEXT_LENGTH)}…` : value;

const alertFilters = z.object({
  text: text.optional().describe("Found in the rule name or description"),
  severities,
  status: z.enum(["new", "acknowledged", "resolved"]).optional(),
  computer: text.optional().describe("Part of the computer's name"),
  sourceIp: text.optional(),
  ruleId: text.optional(),
  techniqueId: text.optional().describe("MITRE ATT&CK technique, such as T1110"),
  incidentId: text.optional(),
  from, to,
  includeFalsePositives: z.boolean().default(false),
});

function whereAlerts(organizationId: string, f: z.infer<typeof alertFilters>): SQL | undefined {
  return and(
    eq(alertsTable.organizationId, organizationId),
    containsAny([alertsTable.ruleName, alertsTable.description], f.text),
    f.severities?.length ? inArray(alertsTable.severity, f.severities) : undefined,
    f.status && eq(alertsTable.status, f.status),
    f.computer ? contains(alertsTable.agentName, f.computer) : undefined,
    f.sourceIp ? eq(alertsTable.sourceIp, f.sourceIp) : undefined,
    f.ruleId ? eq(alertsTable.ruleId, f.ruleId) : undefined,
    f.techniqueId ? eq(alertsTable.mitreTechniqueId, f.techniqueId) : undefined,
    f.incidentId ? eq(alertsTable.incidentId, f.incidentId) : undefined,
    f.from ? gte(alertsTable.timestamp, new Date(f.from)) : undefined,
    f.to ? lte(alertsTable.timestamp, new Date(f.to)) : undefined,
    f.includeFalsePositives ? undefined : eq(alertsTable.falsePositive, false),
  );
}

const ALERT_GROUPS = {
  severity: alertsTable.severity, status: alertsTable.status, rule: alertsTable.ruleName, computer: alertsTable.agentName,
  sourceIp: alertsTable.sourceIp, technique: alertsTable.mitreTechniqueId,
};

const formatAlert = (alert: typeof alertsTable.$inferSelect) => ({
  id: alert.id, page: `/alerts/${encodeURIComponent(alert.id)}`, time: alert.timestamp.toISOString(), severity: alert.severity, status: alert.status,
  rule: alert.ruleName, ruleId: alert.ruleId, ruleLevel: alert.ruleLevel, description: shorten(alert.description),
  computer: alert.agentName, sourceIp: alert.sourceIp, technique: alert.mitreTechniqueId, tactic: alert.mitreTactic,
  falsePositive: alert.falsePositive, incidentId: alert.incidentId,
});

const formatIncident = (incident: typeof incidentsTable.$inferSelect) => ({
  id: incident.id, page: `/incidents?id=${incident.id}`, title: shorten(incident.title), description: shorten(incident.description), priority: incident.priority, status: incident.status,
  assignee: incident.assigneeName, alerts: incident.alertCount, created: incident.createdAt.toISOString(), resolved: incident.resolvedAt?.toISOString() ?? null,
});

const listAlerts = (organizationId: string, filters: z.infer<typeof alertFilters>, rows: number) =>
  db.select().from(alertsTable).where(whereAlerts(organizationId, filters)).orderBy(desc(alertsTable.timestamp), desc(alertsTable.id)).limit(rows);

function defineTool<Args extends z.ZodType>(name: string, description: string, args: Args, run: (args: z.infer<Args>) => Promise<unknown>): Tool {
  const { $schema: _, ...parameters } = z.toJSONSchema(args, { io: "input" });
  return {
    name, description, parameters,
    async run(given) {
      // Models often fill in what they do not need with null or an empty text
      const filled = Object.fromEntries(Object.entries(given ?? {}).filter(([, value]) => value !== null && value !== ""));
      const parsed = args.safeParse(filled);
      return parsed.success ? run(parsed.data) : { error: z.prettifyError(parsed.error) };
    },
  };
}

/** What the AI Assistant can read. It sees this organization only, and can change nothing. */
export function createAssistantTools(organizationId: string): Tool[] {
  return [
    defineTool("list_alerts", "Lists alerts, newest first.", alertFilters.extend({ limit }), async ({ limit: rows, ...filters }) => {
      const [alerts, [{ total }]] = await Promise.all([
        listAlerts(organizationId, filters, rows),
        db.select({ total: count() }).from(alertsTable).where(whereAlerts(organizationId, filters)),
      ]);
      return { total, alerts: alerts.map(formatAlert) };
    }),
    defineTool(
      "count_alerts", "Counts alerts per severity, status, rule, computer, source IP address or technique, most frequent first.",
      alertFilters.extend({ groupBy: z.enum(["severity", "status", "rule", "computer", "sourceIp", "technique"]) }),
      async ({ groupBy, ...filters }) => {
        const column = ALERT_GROUPS[groupBy];
        const groups = await db.select({ value: column, alerts: count(), latest: sql<string>`max(${alertsTable.timestamp})`, allAlerts: sql<number>`(sum(count(*)) over ())::int` })
          .from(alertsTable).where(whereAlerts(organizationId, filters)).groupBy(column).orderBy(desc(count()), column).limit(MAX_ROWS);
        return {
          total: groups[0]?.allAlerts ?? 0,
          groups: groups.map(({ value, alerts, latest }) => ({ [groupBy]: value, alerts, latest: new Date(latest).toISOString() })),
        };
      },
    ),
    defineTool(
      "list_incidents", "Lists incidents, newest first. Give an id to get one incident with its latest alerts.",
      z.object({
        id: text.optional(), text: text.optional().describe("Found in the title or description"),
        status: z.enum(["open", "investigating", "resolved"]).optional(), onlyActive: z.boolean().default(false).describe("Leaves out resolved incidents"),
        priorities: severities, limit,
      }),
      async (f) => {
        const where = and(
          eq(incidentsTable.organizationId, organizationId),
          f.id ? eq(incidentsTable.id, f.id) : undefined,
          containsAny([incidentsTable.title, incidentsTable.description], f.text),
          f.status && eq(incidentsTable.status, f.status),
          f.onlyActive ? ne(incidentsTable.status, "resolved") : undefined,
          f.priorities?.length ? inArray(incidentsTable.priority, f.priorities) : undefined,
        );
        const [incidents, [{ total }]] = await Promise.all([
          db.select().from(incidentsTable).where(where).orderBy(desc(incidentsTable.createdAt)).limit(f.limit),
          db.select({ total: count() }).from(incidentsTable).where(where),
        ]);
        if (!f.id || !incidents[0]) return { total, incidents: incidents.map(formatIncident) };
        const alerts = await listAlerts(organizationId, { incidentId: incidents[0].id, includeFalsePositives: true }, MAX_ROWS);
        return { incident: formatIncident(incidents[0]), latestAlerts: alerts.map(formatAlert) };
      },
    ),
    defineTool(
      "list_vulnerabilities", "Lists vulnerabilities found on computers, highest CVSS score first. One row is one CVE in one package on one computer.",
      z.object({
        cve: text.optional().describe("Such as CVE-2024-3094"), computer: text.optional(), package: text.optional(), severities: z.array(z.enum([...SEVERITIES, "unknown"])).optional(),
        status: z.enum(["open", "fixed"]).default("open"), limit,
      }),
      async (f) => {
        const where = and(
          eq(vulnerabilitiesTable.organizationId, organizationId), eq(vulnerabilitiesTable.status, f.status),
          f.cve ? ilike(vulnerabilitiesTable.cveId, f.cve.replace(/[\\%_]/g, "\\$&")) : undefined,
          f.computer ? contains(vulnerabilitiesTable.agentName, f.computer) : undefined,
          f.package ? contains(vulnerabilitiesTable.packageName, f.package) : undefined,
          f.severities?.length ? inArray(vulnerabilitiesTable.severity, f.severities) : undefined,
        );
        const [vulnerabilities, [{ total }]] = await Promise.all([
          db.select().from(vulnerabilitiesTable).where(where).orderBy(desc(vulnerabilitiesTable.cvssScore), vulnerabilitiesTable.cveId, vulnerabilitiesTable.id).limit(f.limit),
          db.select({ total: count() }).from(vulnerabilitiesTable).where(where),
        ]);
        return {
          total, page: "/vulnerabilities",
          vulnerabilities: vulnerabilities.map((v) => ({
            cve: v.cveId, severity: v.severity, cvss: v.cvssScore, computer: v.agentName, package: v.packageName, version: v.packageVersion,
            fixedIn: v.fixedVersion, description: shorten(v.description ?? v.title), detected: v.detectedAt.toISOString(),
          })),
        };
      },
    ),
    defineTool(
      "list_computers", "Lists the computers that Wazuh watches, and whether they are connected.",
      z.object({ name: text.optional().describe("Part of the name"), status: z.enum(["active", "disconnected", "pending", "never_connected"]).optional(), limit }),
      async (f) => {
        const where = and(
          eq(wazuhAgentsTable.organizationId, organizationId),
          f.name ? contains(wazuhAgentsTable.name, f.name) : undefined,
          f.status && eq(wazuhAgentsTable.status, f.status),
        );
        const [computers, [{ total }]] = await Promise.all([
          db.select().from(wazuhAgentsTable).where(where).orderBy(wazuhAgentsTable.name, wazuhAgentsTable.id).limit(f.limit),
          db.select({ total: count() }).from(wazuhAgentsTable).where(where),
        ]);
        return {
          total, page: "/agents",
          computers: computers.map((c) => ({ name: c.name, status: c.status, os: c.os, ip: c.ip, wazuhVersion: c.version, lastSeen: c.lastKeepAlive?.toISOString() ?? null })),
        };
      },
    ),
  ];
}

const LABELS: Record<string, string> = {
  list_alerts: "alerts", count_alerts: "alerts", list_incidents: "incidents", list_vulnerabilities: "vulnerabilities", list_computers: "computers",
};

/** Turns the names of used tools into words for people. */
export const describeLookups = (used: string[]): string[] => [...new Set(used.flatMap((name) => LABELS[name] ?? []))];
