import type { Report } from "@workspace/api-client-react";
import { endOfMonth, endOfWeek, format, parseISO, startOfWeek } from "date-fns";

export const REPORT_TYPES = { daily: "Daily", weekly: "Weekly", monthly: "Monthly" } as const;
export type ReportType = keyof typeof REPORT_TYPES;

export const formatReportType = (type: string) => REPORT_TYPES[type as ReportType] ?? type;

const DAY = "MMM d, yyyy";

/** The dates that a report covers, given any date in it. */
export function formatPeriod({ type, period }: Pick<Report, "type" | "period">): string {
  const date = parseISO(period);
  if (Number.isNaN(date.getTime())) return period;
  if (type === "weekly") return `${format(startOfWeek(date, { weekStartsOn: 1 }), DAY)} to ${format(endOfWeek(date, { weekStartsOn: 1 }), DAY)}`;
  if (type === "monthly") return format(endOfMonth(date), "MMMM yyyy");
  return format(date, DAY);
}
