import { pgTable, text, timestamp, boolean, index, jsonb } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

export const CHANNEL_TYPES = ["slack", "teams", "email"] as const;
export type ChannelType = (typeof CHANNEL_TYPES)[number];
export const ALERT_MIN_SEVERITIES = ["critical", "high"] as const;

export const notificationChannelsTable = pgTable("notification_channels", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  organizationId: text("organization_id").notNull(),
  name: text("name").notNull(),
  type: text("type").notNull(),
  enabled: boolean("enabled").notNull().default(true),
  // Used by earlier versions. The link now has its own column.
  config: jsonb("config").$type<Record<string, unknown>>().notNull().default({}),
  // AES-256-GCM, see credentials.ts in api-server
  encryptedUrl: text("encrypted_url"),
  // Only for email
  recipients: text("recipients").array().notNull().default([]),
  // The least serious alerts to send. Empty means none.
  alertMinSeverity: text("alert_min_severity", { enum: ALERT_MIN_SEVERITIES }).default("critical"),
  sendsIncidents: boolean("sends_incidents").notNull().default(true),
  lastSentAt: timestamp("last_sent_at", { withTimezone: true }),
  lastError: text("last_error"),
  // Set while sending, and after a failure
  nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
});

/** What still has to be sent. Each row has either an alert or an incident. */
export const notificationQueueTable = pgTable("notification_queue", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  channelId: text("channel_id").notNull(),
  alertId: text("alert_id"),
  incidentId: text("incident_id"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [index("notification_queue_channel_idx").on(table.channelId, table.createdAt)]);

export const insertNotificationChannelSchema = createInsertSchema(notificationChannelsTable).omit({ id: true, createdAt: true, updatedAt: true });
export type InsertNotificationChannel = z.infer<typeof insertNotificationChannelSchema>;
export type NotificationChannel = typeof notificationChannelsTable.$inferSelect;
