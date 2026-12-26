import { CHANNEL_TYPES, db, notificationChannelsTable, type ChannelType } from "@workspace/db";
import { and, eq, isNull } from "drizzle-orm";
import { encryptCredential } from "./credentials";
import { logger } from "./logger";
import type { Notification } from "./notificationMessage";
import { toSlackPayload, toTeamsPayload } from "./notificationMessage";

const TIMEOUT_MS = 10_000;
const MAX_URL_LENGTH = 2_000;

/** The message is safe to show and never contains the link. */
export class WebhookError extends Error {}

const SERVICES: Record<ChannelType, { name: string; example: string; accepts: (url: URL) => boolean; toPayload: (notification: Notification) => object }> = {
  slack: {
    name: "Slack",
    example: "https://hooks.slack.com/services/…",
    accepts: ({ hostname, pathname }) => hostname === "hooks.slack.com" && pathname.startsWith("/services/"),
    toPayload: toSlackPayload,
  },
  teams: {
    name: "Teams",
    example: "https://….environment.api.powerplatform.com/…",
    // Links from before August 2025 use logic.azure.com
    accepts: ({ hostname }) => hostname.endsWith(".environment.api.powerplatform.com") || hostname.endsWith(".logic.azure.com"),
    toPayload: toTeamsPayload,
  },
};

export const isChannelType = (type: unknown): type is ChannelType => CHANNEL_TYPES.includes(type as ChannelType);

/** Only links of the service itself, so that nobody can make the server call other addresses, such as internal ones. */
export function parseWebhookUrl(type: ChannelType, value: unknown): string {
  const text = typeof value === "string" ? value.trim() : "";
  const url = text.length <= MAX_URL_LENGTH && URL.canParse(text) ? new URL(text) : null;
  const { name, example, accepts } = SERVICES[type];
  if (!url || url.protocol !== "https:" || url.port || url.username || url.password || !accepts(url)) {
    throw new WebhookError(`Enter a ${name} webhook link. It looks like ${example}`);
  }
  return url.href;
}

function explainStatus(status: number, name: string): string {
  if ([401, 403, 404, 410].includes(status)) return `${name} no longer accepts this link. Create a new one in ${name} and save it here.`;
  if (status === 429) return `${name} is receiving too many messages. SentinelIQ will try again later.`;
  if (status >= 500) return `${name} has a problem right now (status ${status}).`;
  return `${name} refused the message (status ${status}).`;
}

export async function sendToWebhook(type: ChannelType, url: string, notification: Notification): Promise<void> {
  const { name, toPayload } = SERVICES[type];
  let response: Response;
  try {
    response = await fetch(parseWebhookUrl(type, url), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(toPayload(notification)),
      // Following one could lead to an address that was not checked
      redirect: "error",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (err) {
    if (err instanceof WebhookError) throw err;
    throw new WebhookError(`${name} could not be reached. Check that the SentinelIQ server has internet access.`);
  }
  await response.body?.cancel();
  if (!response.ok) throw new WebhookError(explainStatus(response.status, name));
}

/** Earlier versions kept links in plain text in the free-form settings of a channel. Safe to run repeatedly. */
export async function encryptLegacyWebhookLinks(): Promise<void> {
  const channels = await db.select().from(notificationChannelsTable).where(isNull(notificationChannelsTable.encryptedUrl));
  let moved = 0;
  for (const { id, type, config } of channels) {
    if (!isChannelType(type)) continue;
    const link = Object.values(config ?? {}).flatMap((value) => {
      try {
        return [parseWebhookUrl(type, value)];
      } catch {
        return [];
      }
    })[0];
    if (!link) continue;
    await db.update(notificationChannelsTable).set({ encryptedUrl: encryptCredential(link), config: {} })
      .where(and(eq(notificationChannelsTable.id, id), isNull(notificationChannelsTable.encryptedUrl)));
    moved++;
  }
  if (moved) logger.info({ count: moved }, "Encrypted webhook links stored in plain text");
}
