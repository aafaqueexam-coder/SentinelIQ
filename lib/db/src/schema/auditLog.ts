import { pgTable, text, timestamp, index } from "drizzle-orm/pg-core";

/** Who changed what. Entries are only ever added. */
export const auditLogTable = pgTable("audit_log", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  organizationId: text("organization_id").notNull(),
  // Empty when SentinelIQ did it by itself
  userId: text("user_id"),
  // Copied, so entries still make sense after someone was removed
  userName: text("user_name").notNull(),
  userEmail: text("user_email"),
  category: text("category").notNull(),
  // Reads as a sentence after the name. Never contains passwords or keys.
  message: text("message").notNull(),
  targetId: text("target_id"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [index("audit_log_organization_created_idx").on(table.organizationId, table.createdAt)]);

export type AuditLogEntry = typeof auditLogTable.$inferSelect;
