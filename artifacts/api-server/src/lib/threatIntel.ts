import type { IpCheckResult, IpCheckSource } from "@workspace/db";

const TIMEOUT_MS = 10_000;
const REPORT_DAYS = 90;
const MAX_TEXT_LENGTH = 200;

/** The message is safe to show and never contains the key. */
export class ThreatIntelError extends Error {}

type Json = Record<string, unknown>;

interface Source {
  name: string;
  keyVariable: string;
  toRequest: (ip: string, key: string) => { url: string; headers: Record<string, string> };
  /** The answer comes from another company, so nothing in it is taken for granted. */
  read: (data: Json) => IpCheckResult;
}

const toObject = (value: unknown): Json => (typeof value === "object" && value !== null ? value as Json : {});
const toCount = (value: unknown) => (typeof value === "number" && value >= 0 ? value : 0);
const toText = (value: unknown) => (typeof value === "string" && value ? value.slice(0, MAX_TEXT_LENGTH) : null);

export const IP_SOURCES: Record<IpCheckSource, Source> = {
  abuseipdb: {
    name: "AbuseIPDB",
    keyVariable: "ABUSEIPDB_API_KEY",
    toRequest: (ip, key) => ({
      url: `https://api.abuseipdb.com/api/v2/check?${new URLSearchParams({ ipAddress: ip, maxAgeInDays: String(REPORT_DAYS) })}`,
      headers: { Key: key, Accept: "application/json" },
    }),
    read({ abuseConfidenceScore, totalReports, lastReportedAt, countryCode, isp }) {
      if (typeof abuseConfidenceScore !== "number") throw new ThreatIntelError("AbuseIPDB sent an answer that SentinelIQ cannot read.");
      const reported = toText(lastReportedAt);
      return {
        abuseScore: abuseConfidenceScore, reports: toCount(totalReports),
        lastReportedAt: reported && !Number.isNaN(Date.parse(reported)) ? new Date(reported).toISOString() : null,
        country: toText(countryCode), owner: toText(isp),
      };
    },
  },
  virustotal: {
    name: "VirusTotal",
    keyVariable: "VIRUSTOTAL_API_KEY",
    toRequest: (ip, key) => ({ url: `https://www.virustotal.com/api/v3/ip_addresses/${encodeURIComponent(ip)}`, headers: { "x-apikey": key, Accept: "application/json" } }),
    read({ attributes }) {
      const { last_analysis_stats: stats, country, as_owner: owner } = toObject(attributes);
      if (typeof stats !== "object" || stats === null) throw new ThreatIntelError("VirusTotal sent an answer that SentinelIQ cannot read.");
      const { malicious, suspicious } = stats as Json;
      return {
        malicious: toCount(malicious), suspicious: toCount(suspicious), vendors: Object.values(stats).reduce<number>((sum, count) => sum + toCount(count), 0),
        country: toText(country), owner: toText(owner),
      };
    },
  },
};

const getKey = (source: IpCheckSource) => process.env[IP_SOURCES[source].keyVariable]?.trim();

export const isSourceSetUp = (source: IpCheckSource) => !!getKey(source);

/** Only for public addresses, see isPublicIp. */
export async function checkIp(source: IpCheckSource, ip: string): Promise<IpCheckResult> {
  const { name, keyVariable, toRequest, read } = IP_SOURCES[source];
  const { url, headers } = toRequest(ip, getKey(source) ?? "");
  let response: Response;
  let body: Json;
  try {
    response = await fetch(url, { headers, redirect: "error", signal: AbortSignal.timeout(TIMEOUT_MS) });
    body = response.ok ? toObject(await response.json()) : {};
    if (!response.ok) await response.body?.cancel();
  } catch (err) {
    throw new ThreatIntelError(`${name} could not be reached or sent an unreadable answer.`, { cause: err });
  }
  if (response.status === 401 || response.status === 403) throw new ThreatIntelError(`${name} refused the key. Ask your administrator to check ${keyVariable}.`);
  if (response.status === 429) throw new ThreatIntelError(`The request limit of ${name} was reached. Try again later.`);
  if (!response.ok) throw new ThreatIntelError(`${name} could not check this address (status ${response.status}).`);
  return read(toObject(body.data));
}
