import type { ReactNode } from "react";
import type { ReportContent } from "@workspace/api-client-react";
import { format, parseISO } from "date-fns";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

const SEVERITIES = ["critical", "high", "medium", "low"] as const;
const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1).replaceAll("_", " ");

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-4">
      <h2 className="break-after-avoid border-b border-border pb-2 text-xl font-semibold">{title}</h2>
      {children}
    </section>
  );
}

function Figures({ items }: { items: [label: string, value: number | string, detail?: string][] }) {
  return (
    <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4 print:grid-cols-4">
      {items.map(([label, value, detail]) => (
        <div key={label} className="break-inside-avoid">
          <dt className="text-sm text-muted-foreground">{label}</dt>
          <dd className="text-2xl font-semibold">{typeof value === "number" ? value.toLocaleString() : value}</dd>
          {detail && <dd className="text-xs text-muted-foreground">{detail}</dd>}
        </div>
      ))}
    </dl>
  );
}

/** Text columns first, then numbers aligned to the right. */
function DataTable({ title, columns, rows, empty }: { title: string; columns: string[]; rows: (string | number)[][]; empty: string }) {
  const isNumber = (index: number) => typeof rows[0]?.[index] === "number";
  return (
    <div className="space-y-1">
      <h3 className="break-after-avoid text-sm font-medium">{title}</h3>
      {rows.length === 0 ? <p className="text-sm text-muted-foreground">{empty}</p> : (
        <Table>
          <TableHeader>
            <TableRow>{columns.map((column, i) => <TableHead key={column} className={isNumber(i) ? "text-right" : ""}>{column}</TableHead>)}</TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row, r) => (
              <TableRow key={r} className="break-inside-avoid">
                {row.map((cell, i) => (
                  <TableCell key={columns[i]} className={isNumber(i) ? "text-right tabular-nums" : "[overflow-wrap:anywhere]"}>
                    {typeof cell === "number" ? cell.toLocaleString() : cell}
                  </TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </div>
  );
}

export function ReportView({ type, content }: { type: string; content: ReportContent }) {
  const { alerts, incidents, vulnerabilities } = content;
  const before = { daily: "Day before", weekly: "Week before", monthly: "Month before" }[type] ?? "Period before";
  const hiddenIncidents = incidents.opened - incidents.list.length;
  const formatTime = (time: string) => new Date(time).toLocaleString("en", { dateStyle: "medium", timeStyle: "short", timeZone: content.timeZone });
  const topRows = (rows: { name: string; count: number }[]) => rows.map((row) => [row.name, row.count]);

  return (
    <div className="space-y-8">
      {(!content.isFinished || content.gaps.length > 0) && (
        <div className="break-inside-avoid rounded-md border border-border p-4 text-sm">
          <p className="font-medium">This report is not complete</p>
          <ul className="mt-1 list-disc space-y-1 pl-5 text-muted-foreground">
            {!content.isFinished && <li>It was made before the period ended.</li>}
            {content.gaps.map((gap) => <li key={gap}>{gap}</li>)}
          </ul>
        </div>
      )}

      <Section title="Alerts">
        <Figures items={[
          ["Collected", alerts.total, alerts.previousTotal === null ? undefined : `${before}: ${alerts.previousTotal.toLocaleString()}`],
          ["Not resolved yet", alerts.unresolved],
          ["Marked as false positive", alerts.falsePositives],
        ]} />
        <Figures items={SEVERITIES.map((severity) => [capitalize(severity), alerts[severity]])} />
        <DataTable title="Most frequent rules" columns={["Rule", "Alerts"]} rows={topRows(alerts.topRules)} empty="No alerts." />
        <DataTable title="Computers with the most alerts" columns={["Computer", "Alerts"]} rows={topRows(alerts.topComputers)} empty="No alerts." />
        <DataTable title="Most frequent source addresses" columns={["Address", "Alerts"]} rows={topRows(alerts.topSourceIps)} empty="No alerts with a source address." />
        {type !== "daily" && (
          <DataTable
            title="Alerts per day" columns={["Day", ...SEVERITIES.map(capitalize)]} empty="No days."
            rows={alerts.perDay.map((day) => [format(parseISO(day.date), "EEE, MMM d"), ...SEVERITIES.map((severity) => day[severity])])}
          />
        )}
      </Section>

      <Section title="Incidents">
        <Figures items={[["Opened", incidents.opened], ["Resolved", incidents.resolved]]} />
        <DataTable
          title="Opened in this period" columns={["Title", "Priority", "Status", "Assigned to", "Opened"]} empty="No incidents were opened."
          rows={incidents.list.map((i) => [i.title, capitalize(i.priority), capitalize(i.status), i.assigneeName ?? "Nobody", formatTime(i.createdAt)])}
        />
        {hiddenIncidents > 0 && <p className="text-sm text-muted-foreground">And {hiddenIncidents.toLocaleString()} older ones.</p>}
      </Section>

      <Section title="Vulnerabilities">
        <Figures items={[["Detected", vulnerabilities.detected], ["Fixed", vulnerabilities.fixed]]} />
      </Section>

      <Section title="When this report was made">
        <Figures items={[
          ["Security score", content.securityScore ?? "Unknown", content.securityScore === null ? "Some data is missing" : "Out of 100, a rough guide"],
          ["Active incidents", incidents.activeNow],
        ]} />
        <h3 className="break-after-avoid text-sm font-medium">Open vulnerabilities</h3>
        <Figures items={SEVERITIES.map((severity) => [capitalize(severity), vulnerabilities.openNow[severity]])} />
        <DataTable
          title="Most serious open vulnerabilities" columns={["CVE", "Score out of 10", "Computers"]} empty="No open vulnerabilities."
          rows={vulnerabilities.worstOpen.map((v) => [v.cveId, v.cvssScore, v.computers])}
        />
      </Section>
    </div>
  );
}
