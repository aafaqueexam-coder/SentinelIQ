import { jsonb, pgTable, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";

export const IP_CHECK_SOURCES = ["abuseipdb", "virustotal"] as const;
export type IpCheckSource = (typeof IP_CHECK_SOURCES)[number];

/** What a source knows about an address. An unknown address has only zeros. */
export interface IpCheckResult {
  /** AbuseIPDB: 0 to 100, how sure it is that the address is abusive. */
  abuseScore?: number;
  reports?: number;
  lastReportedAt?: string | null;
  /** VirusTotal: how many security vendors rate it this way. */
  malicious?: number;
  suspicious?: number;
  vendors?: number;
  country: string | null;
  owner: string | null;
}

/** The latest answers, kept because the services limit the number of requests. */
export const ipChecksTable = pgTable("ip_checks", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  organizationId: text("organization_id").notNull(),
  ip: text("ip").notNull(),
  source: text("source", { enum: IP_CHECK_SOURCES }).notNull(),
  result: jsonb("result").$type<IpCheckResult>().notNull(),
  checkedAt: timestamp("checked_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [uniqueIndex("ip_checks_organization_ip_source_idx").on(table.organizationId, table.ip, table.source)]);

export type IpCheck = typeof ipChecksTable.$inferSelect;
