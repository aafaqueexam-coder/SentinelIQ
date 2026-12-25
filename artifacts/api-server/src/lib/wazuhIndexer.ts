import { basicAuthorization, requestJson, WazuhError, type WazuhServer } from "./wazuhHttp";

const ALERTS_INDEX = "wazuh-alerts-*";
const VULNERABILITIES_INDEX = "wazuh-states-vulnerabilities-*";
const PAGE_SIZE = 500;
/** Only what is stored, because full alerts can be very large. */
const ALERT_FIELDS = [
  "timestamp", "full_log", "agent.id", "agent.name", "agent.ip",
  "rule.id", "rule.level", "rule.description", "rule.mitre.id", "rule.mitre.tactic", "rule.mitre.technique",
  "data.srcip", "data.win.eventdata.ipAddress", "data.aws.sourceIPAddress",
];

const VULNERABILITY_FIELDS = [
  "agent.id", "agent.name", "package.name", "package.version", "vulnerability.id", "vulnerability.description",
  "vulnerability.severity", "vulnerability.score.base", "vulnerability.detected_at", "vulnerability.scanner.condition",
];
/** Together these identify a vulnerability. Paging depends on them too, so they must not change for one finding. */
const VULNERABILITY_KEY = ["agent.id", "vulnerability.id", "package.name", "package.version", "package.architecture", "package.path"];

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

export interface WazuhVulnerabilityHit {
  _source: {
    agent?: { id?: string; name?: string };
    package?: { name?: string; version?: string };
    vulnerability?: {
      id?: string;
      description?: string;
      severity?: string;
      score?: { base?: number };
      detected_at?: string;
      scanner?: { condition?: string };
    };
  };
  sort: unknown[];
}

function explainStatus(status: number, index: string): WazuhError {
  if (status === 401) return new WazuhError("The indexer rejected the username or password.");
  if (status === 403) return new WazuhError(`This indexer user is not allowed to read ${index}.`);
  if (status === 429) return new WazuhError("The indexer is too busy. Try again in a few minutes.");
  return new WazuhError(`The indexer answered with an unexpected error (${status}).`);
}

/** Returns null when no index matches. */
async function search<Hit>(server: WazuhServer, index: string, body: Record<string, unknown>): Promise<Hit[] | null> {
  const { status, body: result } = await requestJson(server, {
    method: "POST",
    path: `/${index}/_search`,
    authorization: basicAuthorization(server),
    body: { track_total_hits: false, ...body },
  });
  if (status !== 200) throw explainStatus(status, index);
  if (!Array.isArray(result?.hits?.hits)) {
    throw new WazuhError("The server did not answer like a Wazuh indexer. Check the address and port.");
  }
  // The indexer answers with what it has when part of it is down. Accepting that would miss data.
  if (result.timed_out || result._shards?.failed) throw new WazuhError("The indexer could not search everything. Try again.");
  return result._shards?.total === 0 ? null : result.hits.hits;
}

/** Confirms that the user can sign in and search alerts. */
export async function checkAlertAccess(server: WazuhServer): Promise<void> {
  await search(server, ALERTS_INDEX, { size: 0 });
}

/** Confirms that the user can search vulnerabilities. */
export async function checkVulnerabilityAccess(server: WazuhServer): Promise<void> {
  await search(server, VULNERABILITIES_INDEX, { size: 0 });
}

/** Alerts since the given time, oldest first, one page at a time. */
export async function* readAlerts(server: WazuhServer, since: Date, minLevel: number): AsyncGenerator<WazuhAlertHit[]> {
  let after: unknown[] | undefined;
  while (true) {
    const hits = (await search<WazuhAlertHit>(server, ALERTS_INDEX, {
      size: PAGE_SIZE,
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
    })) ?? [];
    if (hits.length) yield hits;
    if (hits.length < PAGE_SIZE) return;
    after = hits[hits.length - 1].sort;
  }
}

/**
 * Every current vulnerability, one page at a time. Yields null when the indexer has no vulnerability data,
 * which is different from having no vulnerabilities.
 */
export async function* readVulnerabilities(server: WazuhServer): AsyncGenerator<WazuhVulnerabilityHit[] | null> {
  let after: unknown[] | undefined;
  while (true) {
    const hits = await search<WazuhVulnerabilityHit>(server, VULNERABILITIES_INDEX, {
      size: PAGE_SIZE,
      _source: VULNERABILITY_FIELDS,
      sort: VULNERABILITY_KEY.map((field) => ({ [field]: { order: "asc", unmapped_type: "keyword" } })),
      ...(after && { search_after: after }),
    });
    if (!hits) {
      // Gone halfway through, so the list is not complete
      if (after) throw new WazuhError("The vulnerability data was removed while it was being read. Try again.");
      yield null;
      return;
    }
    if (hits.length) yield hits;
    if (hits.length < PAGE_SIZE) return;
    after = hits[hits.length - 1].sort;
  }
}
