import { index, integer, jsonb, pgTable, text, timestamp } from "drizzle-orm/pg-core";

export const CHECK_RESULTS = ["passed", "failed", "not_applicable"] as const;
export type CheckResult = (typeof CHECK_RESULTS)[number];

/** Which requirements of a framework a check belongs to, as Wazuh names them, such as "pci_dss_v4.0". */
export interface CheckFramework {
  framework: string;
  requirements: string[];
}

/** One configuration check of a Wazuh policy, such as "Ensure SSH root login is disabled". */
export const complianceChecksTable = pgTable("compliance_checks", {
  // "<connection id>:<policy id>:<check number>"
  id: text("id").primaryKey(),
  organizationId: text("organization_id").notNull(),
  connectionId: text("connection_id").notNull(),
  title: text("title").notNull(),
  description: text("description"),
  rationale: text("rationale"),
  remediation: text("remediation"),
  frameworks: jsonb("frameworks").$type<CheckFramework[]>().notNull().default([]),
}, (table) => [index("compliance_checks_organization_idx").on(table.organizationId)]);

/** The latest result of a policy on one computer. */
export const complianceScansTable = pgTable("compliance_scans", {
  // "<agent id>:<policy id>"
  id: text("id").primaryKey(),
  organizationId: text("organization_id").notNull(),
  agentId: text("agent_id").notNull(),
  policyName: text("policy_name").notNull(),
  passed: integer("passed").notNull(),
  failed: integer("failed").notNull(),
  scannedAt: timestamp("scanned_at", { withTimezone: true }),
  // Changes with every scan
  version: text("version").notNull(),
}, (table) => [index("compliance_scans_agent_idx").on(table.agentId), index("compliance_scans_organization_idx").on(table.organizationId)]);

export const complianceResultsTable = pgTable("compliance_results", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  organizationId: text("organization_id").notNull(),
  scanId: text("scan_id").notNull(),
  checkId: text("check_id").notNull(),
  agentId: text("agent_id").notNull(),
  result: text("result", { enum: CHECK_RESULTS }).notNull(),
}, (table) => [
  index("compliance_results_scan_idx").on(table.scanId),
  index("compliance_results_agent_idx").on(table.agentId),
  index("compliance_results_check_idx").on(table.checkId),
  index("compliance_results_organization_idx").on(table.organizationId),
]);

export type ComplianceCheck = typeof complianceChecksTable.$inferSelect;
export type ComplianceScan = typeof complianceScansTable.$inferSelect;
