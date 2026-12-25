import { basicAuthorization, requestJson, WazuhError, type WazuhServer } from "./wazuhHttp";

const ALERTS_PATH = "/wazuh-alerts-*/_search";
const PAGE_SIZE = 500;
/** Only what is stored, because full alerts can be very large. */
const ALERT_FIELDS = [
  "timestamp", "full_log", "agent.id", "agent.name", "agent.ip",
  "rule.id", "rule.level", "rule.description", "rule.mitre.id", "rule.mitre.tactic", "rule.mitre.technique",
  "data.srcip", "data.win.eventdata.ipAddress", "data.aws.sourceIPAddress",
];

export interface WazuhAlertSource {
  timestamp?: string;
  full_log?: string;
  agent?: { id?: string; name?: string; ip?: string };
  rule?: {
    id?: string;
    level?: number;
    description?: string;
    mitre?: { id?: string[]; tactic?: string[]; technique?: string[] };
  };
  data?: {
    srcip?: string;
    win?: { eventdata?: { ipAddress?: string } };
    aws?: { sourceIPAddress?: string };
  };
}

export interface WazuhAlertHit {
  _id: string;
  _source: WazuhAlertSource;
  sort: unknown[];
}

function explainStatus(status: number): WazuhError {
  if (status === 401) return new WazuhError("The indexer rejected the username or password.");
  if (status === 403) return new WazuhError("This indexer user is not allowed to read alerts.");
  if (status === 429) return new WazuhError("The indexer is too busy. Try again in a few minutes.");
  return new WazuhError(`The indexer answered with an unexpected error (${status}).`);
}

async function searchAlerts(server: WazuhServer, search: Record<string, unknown>): Promise<WazuhAlertHit[]> {
  const { status, body } = await requestJson(server, {
    method: "POST",
    path: ALERTS_PATH,
    authorization: basicAuthorization(server),
    body: search,
  });
  if (status !== 200) throw explainStatus(status);
  if (!Array.isArray(body?.hits?.hits)) {
    throw new WazuhError("The server did not answer like a Wazuh indexer. Check the address and port.");
  }
  // The indexer answers with what it has when part of it is down. Accepting that would skip alerts for good.
  if (body.timed_out || body._shards?.failed) throw new WazuhError("The indexer could not search all alerts. Try again.");
  return body.hits.hits;
}

/** Confirms that the user can sign in and search alerts. */
export async function checkIndexerAccess(server: WazuhServer): Promise<void> {
  await searchAlerts(server, { size: 0, track_total_hits: false });
}

/** Alerts since the given time, oldest first, one page at a time. */
export async function* readAlerts(server: WazuhServer, since: Date, minLevel: number): AsyncGenerator<WazuhAlertHit[]> {
  let after: unknown[] | undefined;
  while (true) {
    const hits = await searchAlerts(server, {
      size: PAGE_SIZE,
      track_total_hits: false,
      _source: ALERT_FIELDS,
      query: {
        bool: {
          filter: [{ range: { timestamp: { gte: since.toISOString() } } }, { range: { "rule.level": { gte: minLevel } } }],
        },
      },
      sort: [
        { timestamp: { order: "asc", unmapped_type: "date" } },
        { id: { order: "asc", unmapped_type: "keyword" } },
      ],
      ...(after && { search_after: after }),
    });
    if (hits.length) yield hits;
    if (hits.length < PAGE_SIZE) return;
    after = hits[hits.length - 1].sort;
  }
}
