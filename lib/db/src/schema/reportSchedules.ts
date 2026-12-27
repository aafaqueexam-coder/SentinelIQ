import { boolean, integer, pgTable, text, timestamp } from "drizzle-orm/pg-core";
import { REPORT_TYPES } from "./reports";

/** Creates a report of the last finished day, week or month, and can send it by email. */
export const reportSchedulesTable = pgTable("report_schedules", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  organizationId: text("organization_id").notNull(),
  type: text("type", { enum: REPORT_TYPES }).notNull(),
  // Every day, on Mondays, or on the first of the month
  hour: integer("hour").notNull(),
  timeZone: text("time_zone").notNull(),
  recipients: text("recipients").array().notNull().default([]),
  enabled: boolean("enabled").notNull().default(true),
  nextRunAt: timestamp("next_run_at", { withTimezone: true }).notNull(),
  // The report that still has to be sent
  unsentReportId: text("unsent_report_id"),
  // Set while working on it, and after a failure
  nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }),
  lastRunAt: timestamp("last_run_at", { withTimezone: true }),
  lastError: text("last_error"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export type ReportSchedule = typeof reportSchedulesTable.$inferSelect;
