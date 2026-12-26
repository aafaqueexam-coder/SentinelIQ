import { pgTable, text, timestamp, integer } from "drizzle-orm/pg-core";

/** How long alerts are kept. Without a row, or with alertDays empty, they are never deleted. */
export const alertRetentionTable = pgTable("alert_retention", {
  organizationId: text("organization_id").primaryKey(),
  alertDays: integer("alert_days"),
  nextRunAt: timestamp("next_run_at", { withTimezone: true }),
  lastRunAt: timestamp("last_run_at", { withTimezone: true }),
  lastDeletedCount: integer("last_deleted_count"),
  // Time of the newest alert that was ever deleted
  alertsDeletedUntil: timestamp("alerts_deleted_until", { withTimezone: true }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
});

export type AlertRetention = typeof alertRetentionTable.$inferSelect;
