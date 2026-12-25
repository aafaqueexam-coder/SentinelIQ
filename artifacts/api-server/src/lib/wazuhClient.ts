import { X509Certificate } from "node:crypto";
import http from "node:http";
import https from "node:https";
import tls from "node:tls";

const TIMEOUT_MS = 15_000;
const MAX_RESPONSE_BYTES = 20 * 1024 * 1024;
/** Wazuh recommends at most 500 items per request. */
const PAGE_SIZE = 500;
const MAX_READ_ATTEMPTS = 3;
const AGENT_FIELDS = "id,name,status,ip,version,os.name,os.version,group,lastKeepAlive";
/** Wazuh lists its own server as agent 000. */
const SERVER_AGENT_ID = "000";

/** A failure whose message is safe and useful to show to an administrator. */
export class WazuhError extends Error {}

export interface WazuhCredentials {
  apiUrl: string;
  username: string;
  password: string;
  /** PEM certificate to trust in addition to the public authorities. */
  caCertificate: string | null;
}

export interface WazuhApiAgent {
  id: string;
  name: string;
  status?: string;
  ip?: string;
  version?: string;
  os?: { name?: string; version?: string };
  group?: string[];
  lastKeepAlive?: string;
}

interface AgentPage {
  affected_items: WazuhApiAgent[];
  total_affected_items: number;
}

/** Returns the certificate in a normalized form, or throws a WazuhError. */
export function parseCertificate(pem: string): string {
  if (pem.includes("PRIVATE KEY")) {
    throw new WazuhError("That contains a private key. Paste only the certificate.");
  }
  try {
    return new X509Certificate(pem).toString();
  } catch {
    throw new WazuhError("That is not a valid certificate. It should start with -----BEGIN CERTIFICATE-----");
  }
}

function tlsOptions(caCertificate: string | null): https.RequestOptions {
  if (!caCertificate) return {};
  const trusted = new X509Certificate(caCertificate);
  return {
    ca: [...tls.rootCertificates, caCertificate],
    // Wazuh's default certificate only names "localhost". When the server presents exactly the
    // certificate the administrator saved, its name does not matter. Anything else must match.
    checkServerIdentity: (host, presented) =>
      presented.fingerprint256 === trusted.fingerprint256 ? undefined : tls.checkServerIdentity(host, presented),
  };
}

function explainNetworkError(error: NodeJS.ErrnoException): WazuhError {
  switch (error.code) {
    case "ENOTFOUND":
    case "EAI_AGAIN":
      return new WazuhError("The server name in the address was not found.");
    case "ECONNREFUSED":
      return new WazuhError("The server refused the connection. Check the address and port (usually 55000).");
    case "DEPTH_ZERO_SELF_SIGNED_CERT":
    case "SELF_SIGNED_CERT_IN_CHAIN":
    case "UNABLE_TO_VERIFY_LEAF_SIGNATURE":
    case "UNABLE_TO_GET_ISSUER_CERT_LOCALLY":
      return new WazuhError("The server's certificate is not trusted. Edit the connection and add its certificate.");
    case "ERR_TLS_CERT_ALTNAME_INVALID":
      return new WazuhError("The server's certificate was issued for a different name than the one in the address.");
    case "CERT_HAS_EXPIRED":
      return new WazuhError("The server's certificate has expired.");
    default:
      return new WazuhError("Could not connect to the server. Check the address and that it is reachable from SentinelIQ.");
  }
}

function explainStatus(status: number, isLogin: boolean): WazuhError {
  if (status === 401) {
    return new WazuhError(isLogin ? "Wazuh rejected the username or password." : "Wazuh ended the session. Try again.");
  }
  if (status === 403) return new WazuhError("This Wazuh user is not allowed to read agents.");
  if (status === 429) return new WazuhError("Wazuh is receiving too many requests. Try again in a few minutes.");
  return new WazuhError(`Wazuh answered with an unexpected error (${status}).`);
}

function requestData(
  credentials: WazuhCredentials,
  method: "GET" | "POST",
  path: string,
  authorization: string,
): Promise<unknown> {
  const url = new URL(credentials.apiUrl.replace(/\/+$/, "") + path);
  const options = { method, headers: { authorization, accept: "application/json" } };

  return new Promise((resolve, reject) => {
    const onResponse = (response: http.IncomingMessage) => {
      const chunks: Buffer[] = [];
      let size = 0;
      response.on("data", (chunk: Buffer) => {
        size += chunk.length;
        if (size > MAX_RESPONSE_BYTES) request.destroy(new WazuhError("Wazuh sent an unexpectedly large response."));
        else chunks.push(chunk);
      });
      response.on("error", fail);
      response.on("end", () => {
        clearTimeout(timer);
        if (response.statusCode !== 200) return reject(explainStatus(response.statusCode ?? 0, method === "POST"));
        try {
          const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
          // Wazuh reports partial failures with status 200 and a non-zero error
          if (body.error) return reject(new WazuhError("Wazuh could not complete the request."));
          resolve(body.data);
        } catch {
          reject(new WazuhError("The server did not answer like a Wazuh API. Check the address and port."));
        }
      });
    };
    const fail = (error: Error) => {
      clearTimeout(timer);
      reject(error instanceof WazuhError ? error : explainNetworkError(error));
    };
    const request =
      url.protocol === "https:"
        ? https.request(url, { ...options, ...tlsOptions(credentials.caCertificate) }, onResponse)
        : http.request(url, options, onResponse);
    // Covers the whole exchange, so a server that answers very slowly cannot block a sync
    const timer = setTimeout(() => request.destroy(new WazuhError("The server took too long to answer.")), TIMEOUT_MS);
    request.on("error", fail);
    request.end();
  });
}

async function signIn(credentials: WazuhCredentials): Promise<string> {
  const basic = Buffer.from(`${credentials.username}:${credentials.password}`).toString("base64");
  const data = (await requestData(credentials, "POST", "/security/user/authenticate", `Basic ${basic}`)) as { token?: unknown } | null;
  if (typeof data?.token !== "string") {
    throw new WazuhError("The server did not answer like a Wazuh API. Check the address and port.");
  }
  return `Bearer ${data.token}`;
}

async function getAgentPage(credentials: WazuhCredentials, authorization: string, offset: number, limit: number): Promise<AgentPage> {
  const query = new URLSearchParams({ offset: `${offset}`, limit: `${limit}`, sort: "+id", select: AGENT_FIELDS });
  const data = (await requestData(credentials, "GET", `/agents?${query}`, authorization)) as Partial<AgentPage> | null;
  if (!Array.isArray(data?.affected_items) || typeof data.total_affected_items !== "number") {
    throw new WazuhError("The server did not answer like a Wazuh API. Check the address and port.");
  }
  return data as AgentPage;
}

/** Signs in and confirms that agents can be read. */
export async function checkWazuhAccess(credentials: WazuhCredentials): Promise<void> {
  await getAgentPage(credentials, await signIn(credentials), 0, 1);
}

/** Reads all pages, or returns null if the list changed meanwhile and agents may have been skipped. */
async function readAllAgents(credentials: WazuhCredentials, authorization: string): Promise<Map<string, WazuhApiAgent> | null> {
  const agents = new Map<string, WazuhApiAgent>();
  let total: number | undefined;
  for (let offset = 0; total === undefined || offset < total; offset += PAGE_SIZE) {
    const page = await getAgentPage(credentials, authorization, offset, PAGE_SIZE);
    if (total !== undefined && page.total_affected_items !== total) return null;
    total = page.total_affected_items;
    for (const agent of page.affected_items) agents.set(agent.id, agent);
  }
  return agents.size === total ? agents : null;
}

/** Every agent known to the server, except the server itself. */
export async function fetchWazuhAgents(credentials: WazuhCredentials): Promise<WazuhApiAgent[]> {
  const authorization = await signIn(credentials);
  for (let attempt = 0; attempt < MAX_READ_ATTEMPTS; attempt++) {
    const agents = await readAllAgents(credentials, authorization);
    if (agents) {
      agents.delete(SERVER_AGENT_ID);
      return [...agents.values()];
    }
  }
  // An incomplete list would wrongly delete the skipped agents here
  throw new WazuhError("The agent list kept changing while it was being read. Try again.");
}
