import { integer, pgTable, primaryKey, text, timestamp } from "drizzle-orm/pg-core";

export const DATA_KINDS = ["vulnerabilities", "incidents", "ai-answers", "activity-log"] as const;
export type DataKind = (typeof DATA_KINDS)[number];

/** How long other data than alerts is kept. Without a row, or with days empty, it is never deleted. */
export const dataRetentionTable = pgTable("data_retention", {
  organizationId: text("organization_id").notNull(),
  kind: text("kind", { enum: DATA_KINDS }).notNull(),
  days: integer("days"),
  nextRunAt: timestamp("next_run_at", { withTimezone: true }),
  lastRunAt: timestamp("last_run_at", { withTimezone: true }),
  lastDeletedCount: integer("last_deleted_count"),
  // Age of the newest entry that was ever deleted
  deletedUntil: timestamp("deleted_until", { withTimezone: true }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
}, (table) => [primaryKey({ columns: [table.organizationId, table.kind] })]);

export type DataRetention = typeof dataRetentionTable.$inferSelect;
