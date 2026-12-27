import { pgTable, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";

export const RULE_TUNING_DECISIONS = ["approved", "rejected"] as const;

/** What someone decided about a recommendation. It stays valid until another kind of action is recommended for the rule. */
export const ruleTuningDecisionsTable = pgTable("rule_tuning_decisions", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  organizationId: text("organization_id").notNull(),
  // Wazuh fills values into some rule names, so one id can have several
  ruleId: text("rule_id").notNull(),
  ruleName: text("rule_name").notNull(),
  action: text("action").notNull(),
  decision: text("decision", { enum: RULE_TUNING_DECISIONS }).notNull(),
  // The change as it was recommended, and as it was approved
  suggestedChange: text("suggested_change").notNull(),
  approvedChange: text("approved_change"),
  note: text("note"),
  decidedByName: text("decided_by_name").notNull(),
  decidedAt: timestamp("decided_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [uniqueIndex("rule_tuning_decisions_rule_idx").on(table.organizationId, table.ruleId, table.ruleName)]);

export type RuleTuningDecision = typeof ruleTuningDecisionsTable.$inferSelect;
