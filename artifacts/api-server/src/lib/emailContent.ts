import type { Report, ReportContent } from "@workspace/db";
import { getPageUrl } from "./appUrl";
import type { Notification } from "./notificationMessage";

interface Table {
  title: string;
  columns: string[];
  rows: (string | number)[][];
}

interface Section {
  title: string;
  lines?: string[];
  tables?: Table[];
}

const SEVERITIES = ["critical", "high", "medium", "low"] as const;
const BORDER = "border-bottom:1px solid #d4d4d8;padding:6px 12px 6px 0;text-align:left;vertical-align:top";

const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1).replaceAll("_", " ");
const toText = (value: string | number) => (typeof value === "number" ? value.toLocaleString("en") : value.replace(/\s+/g, " "));
const escapeHtml = (value: string | number) =>
  toText(value).replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character] ?? character);

function render(title: string, sections: Section[], link: { label: string; url: string | null }) {
  const text = [
    title,
    ...sections.map((section) => [
      section.title.toUpperCase(),
      ...(section.lines ?? []).map((line) => `- ${toText(line)}`),
      ...(section.tables ?? []).map((table) => [`${table.title} (${table.columns.join(" | ")})`, ...table.rows.map((row) => `- ${row.map(toText).join(" | ")}`)].join("\n")),
    ].join("\n")),
    ...(link.url ? [`${link.label}: ${link.url}`] : []),
  ].join("\n\n");

  const renderTable = ({ title: name, columns, rows }: Table) => `<h3 style="font-size:14px;margin:16px 0 4px">${escapeHtml(name)}</h3>
<table style="border-collapse:collapse;font-size:14px"><tr>${columns.map((column) => `<th style="${BORDER}">${escapeHtml(column)}</th>`).join("")}</tr>
${rows.map((row) => `<tr>${row.map((cell) => `<td style="${BORDER}">${escapeHtml(cell)}</td>`).join("")}</tr>`).join("\n")}</table>`;
  const html = `<!DOCTYPE html><html lang="en"><body style="font-family:Arial,sans-serif;color:#18181b;background:#ffffff;max-width:680px;margin:0 auto;padding:16px">
<h1 style="font-size:20px">${escapeHtml(title)}</h1>
${sections.map((section) => `<h2 style="font-size:16px;margin:24px 0 8px">${escapeHtml(section.title)}</h2>
${section.lines?.length ? `<ul style="font-size:14px;padding-left:20px;margin:0">${section.lines.map((line) => `<li>${escapeHtml(line)}</li>`).join("")}</ul>` : ""}
${(section.tables ?? []).map(renderTable).join("\n")}`).join("\n")}
${link.url ? `<p style="margin-top:24px;font-size:14px"><a href="${escapeHtml(link.url)}">${escapeHtml(link.label)}</a></p>` : ""}
</body></html>`;
  return { text, html };
}

export function buildNotificationEmail(notification: Notification) {
  const subject = `SentinelIQ: ${notification.map(({ title }) => title).join(", ")}`;
  return { subject, ...render("SentinelIQ", notification, { label: "Open SentinelIQ", url: getPageUrl("/dashboard") }) };
}

const formatDate = (date: string) => new Date(date).toLocaleDateString("en", { dateStyle: "medium", timeZone: "UTC" });

/** The most important parts of a report. The website shows the rest, such as alerts per day. */
function summarize({ alerts, incidents, vulnerabilities, securityScore, isFinished, gaps, timeZone }: ReportContent): Section[] {
  const listCounts = (counts: Record<(typeof SEVERITIES)[number], number>) => SEVERITIES.map((severity) => `${capitalize(severity)}: ${toText(counts[severity])}`).join(", ");
  const top = (title: string, column: string, rows: { name: string; count: number }[]) =>
    rows.length ? [{ title, columns: [column, "Alerts"], rows: rows.map(({ name, count }) => [name, count]) }] : [];
  const missing = [...(isFinished ? [] : ["It was made before the period ended."]), ...gaps];
  const hidden = incidents.opened - incidents.list.length;
  return [
    ...(missing.length ? [{ title: "This report is not complete", lines: missing }] : []),
    {
      title: "Alerts",
      lines: [
        `Collected: ${toText(alerts.total)}${alerts.previousTotal === null ? "" : ` (period before: ${toText(alerts.previousTotal)})`}`,
        listCounts(alerts), `Not resolved yet: ${toText(alerts.unresolved)}`, `Marked as false positive: ${toText(alerts.falsePositives)}`,
      ],
      tables: [
        ...top("Most frequent rules", "Rule", alerts.topRules), ...top("Computers with the most alerts", "Computer", alerts.topComputers),
        ...top("Most frequent source addresses", "Address", alerts.topSourceIps),
      ],
    },
    {
      title: "Incidents",
      lines: [`Opened: ${toText(incidents.opened)}`, `Resolved: ${toText(incidents.resolved)}`, `Active when this report was made: ${toText(incidents.activeNow)}`, ...(hidden > 0 ? [`${toText(hidden)} older ones are not listed`] : [])],
      tables: incidents.list.length ? [{
        title: "Opened in this period", columns: ["Title", "Priority", "Status", "Opened"],
        rows: incidents.list.map((i) => [i.title, capitalize(i.priority), capitalize(i.status), new Date(i.createdAt).toLocaleString("en", { dateStyle: "medium", timeStyle: "short", timeZone })]),
      }] : [],
    },
    {
      title: "Vulnerabilities",
      lines: [`Detected: ${toText(vulnerabilities.detected)}`, `Fixed: ${toText(vulnerabilities.fixed)}`, `Open when this report was made: ${listCounts(vulnerabilities.openNow)}`],
      tables: vulnerabilities.worstOpen.length ? [{
        title: "Most serious open vulnerabilities", columns: ["CVE", "Score out of 10", "Computers"], rows: vulnerabilities.worstOpen.map((v) => [v.cveId, v.cvssScore, v.computers]),
      }] : [],
    },
    { title: "Security score", lines: [securityScore === null ? "Unknown, because some data is missing" : `${securityScore} out of 100, a rough guide`] },
  ];
}

export function buildReportEmail(report: Pick<Report, "id" | "type">, content: ReportContent) {
  const period = content.from === content.to ? formatDate(content.from) : `${formatDate(content.from)} to ${formatDate(content.to)}`;
  const subject = `SentinelIQ ${report.type} report: ${period}`;
  return { subject, ...render(subject, summarize(content), { label: "Open the full report", url: getPageUrl(`/reports/${report.id}`) }) };
}
