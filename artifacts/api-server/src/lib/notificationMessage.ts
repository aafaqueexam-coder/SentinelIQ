import type { Alert, Incident } from "@workspace/db";
import { getPageUrl } from "./appUrl";

const MAX_LINES = 5;
const MAX_LINE_LENGTH = 200;
const WORST_FIRST = ["critical", "high", "medium", "low"];

interface Section {
  /** Never contains text from alerts or people, so it needs no escaping. */
  title: string;
  lines: string[];
}
export type Notification = Section[];

type AlertSummary = Pick<Alert, "severity" | "ruleName" | "agentName">;
type IncidentSummary = Pick<Incident, "priority" | "title">;

const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

function shorten(text: string): string {
  const characters = Array.from(text.replace(/\s+/g, " ").trim());
  return characters.length > MAX_LINE_LENGTH ? `${characters.slice(0, MAX_LINE_LENGTH).join("")}…` : characters.join("");
}

function toLines<T>(items: T[], getRank: (item: T) => string, describe: (item: T) => string): string[] {
  const sorted = [...items].sort((a, b) => WORST_FIRST.indexOf(getRank(a)) - WORST_FIRST.indexOf(getRank(b)));
  const lines = sorted.slice(0, MAX_LINES).map((item) => shorten(describe(item)));
  const hidden = items.length - lines.length;
  return hidden ? [...lines, `And ${hidden.toLocaleString("en")} more in SentinelIQ`] : lines;
}

function describeAlertCount(alerts: AlertSummary[]): string {
  const counts = WORST_FIRST
    .map((severity) => ({ severity, count: alerts.filter((alert) => alert.severity === severity).length }))
    .filter(({ count }) => count > 0);
  if (counts.length === 1) return `${alerts.length.toLocaleString("en")} new ${counts[0].severity} ${alerts.length === 1 ? "alert" : "alerts"}`;
  return `${alerts.length.toLocaleString("en")} new alerts: ${counts.map(({ severity, count }) => `${count.toLocaleString("en")} ${severity}`).join(", ")}`;
}

/** Everything new goes into one message, so that a busy day does not flood the channel. */
export function buildNotification(alerts: AlertSummary[], incidents: IncidentSummary[]): Notification {
  const sections: Section[] = [];
  if (alerts.length) {
    sections.push({
      title: describeAlertCount(alerts),
      lines: toLines(alerts, ({ severity }) => severity, (alert) => `${capitalize(alert.severity)}: ${alert.ruleName} on ${alert.agentName}`),
    });
  }
  if (incidents.length) {
    sections.push({
      title: incidents.length === 1 ? "1 new incident" : `${incidents.length.toLocaleString("en")} new incidents`,
      lines: toLines(incidents, ({ priority }) => priority, (incident) => `${capitalize(incident.priority)} priority: ${incident.title}`),
    });
  }
  return sections;
}

export const TEST_NOTIFICATION: Notification = [{
  title: "Test from SentinelIQ",
  lines: ["This channel is set up correctly. New alerts and incidents will appear here."],
}];

/**
 * Attackers can influence the text of an alert. As plain text it cannot mention
 * everyone in the channel or hide a link behind other words.
 */
export function toSlackPayload(notification: Notification): object {
  const link = getPageUrl("/alerts");
  const sections = notification.flatMap(({ title, lines }) => [
    { type: "header", text: { type: "plain_text", text: title, emoji: false } },
    { type: "section", text: { type: "plain_text", text: lines.map((line) => `• ${line}`).join("\n"), emoji: false } },
  ]);
  return {
    // Shown in the pop-up on phones and computers
    text: `SentinelIQ: ${notification.map(({ title }) => title).join(", ")}`,
    blocks: link ? [...sections, { type: "section", text: { type: "mrkdwn", text: `<${link}|Open SentinelIQ>` } }] : sections,
  };
}

/** Text in a RichTextBlock is not formatted either, unlike in a TextBlock. */
export function toTeamsPayload(notification: Notification): object {
  const link = getPageUrl("/alerts");
  return {
    type: "message",
    attachments: [{
      contentType: "application/vnd.microsoft.card.adaptive",
      content: {
        $schema: "http://adaptivecards.io/schemas/adaptive-card.json",
        type: "AdaptiveCard",
        version: "1.4",
        body: notification.flatMap(({ title, lines }) => [
          { type: "TextBlock", text: `SentinelIQ: ${title}`, weight: "Bolder", size: "Medium", wrap: true },
          ...lines.map((line) => ({ type: "RichTextBlock", inlines: [{ type: "TextRun", text: line }] })),
        ]),
        ...(link && { actions: [{ type: "Action.OpenUrl", title: "Open SentinelIQ", url: link }] }),
      },
    }],
  };
}
