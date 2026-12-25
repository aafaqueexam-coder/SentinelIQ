import { pgTable, text, timestamp, integer } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

export const wazuhConnectionsTable = pgTable("wazuh_connections", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  organizationId: text("organization_id").notNull(),
  name: text("name").notNull(),
  apiUrl: text("api_url").notNull(),
  username: text("username").notNull(),
  // AES-256-GCM, see credentials.ts in api-server. The column keeps its old name to avoid a migration.
  encryptedPassword: text("password_hash").notNull(),
  // PEM certificate trusted for this server, for self-signed setups
  caCertificate: text("ca_certificate"),
  // The Wazuh indexer holds the alerts and vulnerabilities. It is a separate server with its own user.
  indexerUrl: text("indexer_url"),
  indexerUsername: text("indexer_username"),
  encryptedIndexerPassword: text("encrypted_indexer_password"),
  indexerCaCertificate: text("indexer_ca_certificate"),
  // Alerts below this Wazuh rule level (0-15) are not collected
  alertMinLevel: integer("alert_min_level").notNull().default(7),
  // The next sync reads alerts from this time on
  alertsReadUntil: timestamp("alerts_read_until", { withTimezone: true }),
  // When the list of vulnerabilities was last read completely
  vulnerabilitiesReadAt: timestamp("vulnerabilities_read_at", { withTimezone: true }),
  status: text("status").notNull().default("pending"),
  syncInterval: integer("sync_interval").notNull().default(300),
  // Last attempt, successful or not
  lastSyncAt: timestamp("last_sync_at", { withTimezone: true }),
  lastSyncStatus: text("last_sync_status"),
  lastSyncError: text("last_sync_error"),
  agentCount: integer("agent_count"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
});

export const insertWazuhConnectionSchema = createInsertSchema(wazuhConnectionsTable).omit({ id: true, createdAt: true, updatedAt: true });
export type InsertWazuhConnection = z.infer<typeof insertWazuhConnectionSchema>;
export type WazuhConnection = typeof wazuhConnectionsTable.$inferSelect;
