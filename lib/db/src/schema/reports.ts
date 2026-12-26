import { pgTable, text, timestamp, jsonb } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

export const REPORT_TYPES = ["daily", "weekly", "monthly"] as const;
export type ReportType = (typeof REPORT_TYPES)[number];

interface SeverityCounts { critical: number; high: number; medium: number; low: number }
interface NamedCount { name: string; count: number }

export interface ReportContent {
  /** First and last date, such as 2026-01-31. */
  from: string;
  to: string;
  timeZone: string;
  /** False when the report was made before the period ended. */
  isFinished: boolean;
  /** Reasons why alerts may be missing. */
  gaps: string[];
  alerts: SeverityCounts & {
    total: number;
    falsePositives: number;
    unresolved: number;
    /** null when the periods cannot be compared fairly. */
    previousTotal: number | null;
    perDay: (SeverityCounts & { date: string })[];
    topRules: NamedCount[];
    topComputers: NamedCount[];
    topSourceIps: NamedCount[];
  };
  incidents: {
    opened: number;
    resolved: number;
    activeNow: number;
    list: { title: string; priority: string; status: string; assigneeName: string | null; createdAt: string }[];
  };
  vulnerabilities: {
    detected: number;
    fixed: number;
    openNow: SeverityCounts;
    worstOpen: { cveId: string; cvssScore: number; computers: number }[];
  };
  securityScore: number | null;
}

export const reportsTable = pgTable("reports", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  organizationId: text("organization_id").notNull(),
  type: text("type").notNull(),
  // First date
  period: text("period").notNull(),
  status: text("status").notNull().default("pending"),
  // Empty for reports from before they had any content
  content: jsonb("content").$type<ReportContent>(),
  downloadUrl: text("download_url"),
  generatedAt: timestamp("generated_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const insertReportSchema = createInsertSchema(reportsTable).omit({ id: true, createdAt: true });
export type InsertReport = z.infer<typeof insertReportSchema>;
export type Report = typeof reportsTable.$inferSelect;
