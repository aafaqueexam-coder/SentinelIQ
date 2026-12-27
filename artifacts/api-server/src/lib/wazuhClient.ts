import { basicAuthorization, requestJson, WazuhError, type WazuhServer } from "./wazuhHttp";

/** Wazuh recommends at most 500 items per request. */
const PAGE_SIZE = 500;
const MAX_READ_ATTEMPTS = 3;
const AGENT_FIELDS = "id,name,status,ip,version,os.name,os.version,group,lastKeepAlive";
/** Wazuh lists its own server as agent 000. */
const SERVER_AGENT_ID = "000";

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

/** What Wazuh knows about one computer cannot be read, but others may work. */
export class WazuhAgentError extends WazuhError {}

function explainStatus(status: number, isLogin: boolean, subject: string): WazuhError {
  if (status === 401) {
    return new WazuhError(isLogin ? "Wazuh rejected the username or password." : "Wazuh ended the session. Try again.");
  }
  if (status === 403) return new WazuhError(`This Wazuh user is not allowed to read ${subject}.`);
  if (status === 429) return new WazuhError("Wazuh is receiving too many requests. Try again in a few minutes.");
  return new WazuhError(`Wazuh answered with an unexpected error (${status}).`);
}

async function requestData(server: WazuhServer, method: "GET" | "POST", path: string, authorization: string, subject = "agents"): Promise<unknown> {
  const { status, body } = await requestJson(server, { method, path, authorization });
  if (status !== 200) throw explainStatus(status, method === "POST", subject);
  // Wazuh reports partial failures with status 200 and a non-zero error
  if (body?.error) throw new WazuhError("Wazuh could not complete the request.");
  return body?.data;
}

export async function signIn(server: WazuhServer): Promise<string> {
  const data = (await requestData(server, "POST", "/security/user/authenticate", basicAuthorization(server))) as { token?: unknown } | null;
  if (typeof data?.token !== "string") {
    throw new WazuhError("The server did not answer like a Wazuh API. Check the address and port.");
  }
  return `Bearer ${data.token}`;
}

async function getAgentPage(server: WazuhServer, authorization: string, offset: number, limit: number): Promise<AgentPage> {
  const query = new URLSearchParams({ offset: `${offset}`, limit: `${limit}`, sort: "+id", select: AGENT_FIELDS });
  const data = (await requestData(server, "GET", `/agents?${query}`, authorization)) as Partial<AgentPage> | null;
  if (!Array.isArray(data?.affected_items) || typeof data.total_affected_items !== "number") {
    throw new WazuhError("The server did not answer like a Wazuh API. Check the address and port.");
  }
  return data as AgentPage;
}

/** Signs in and confirms that agents can be read. */
export async function checkWazuhAccess(server: WazuhServer): Promise<void> {
  await getAgentPage(server, await signIn(server), 0, 1);
}

/** Reads all pages, or returns null if the list changed meanwhile and agents may have been skipped. */
async function readAllAgents(server: WazuhServer, authorization: string): Promise<Map<string, WazuhApiAgent> | null> {
  const agents = new Map<string, WazuhApiAgent>();
  let total: number | undefined;
  for (let offset = 0; total === undefined || offset < total; offset += PAGE_SIZE) {
    const page = await getAgentPage(server, authorization, offset, PAGE_SIZE);
    if (total !== undefined && page.total_affected_items !== total) return null;
    total = page.total_affected_items;
    for (const agent of page.affected_items) agents.set(agent.id, agent);
  }
  return agents.size === total ? agents : null;
}

/** Every agent known to the server, except the server itself. */
export async function fetchWazuhAgents(server: WazuhServer): Promise<WazuhApiAgent[]> {
  const authorization = await signIn(server);
  for (let attempt = 0; attempt < MAX_READ_ATTEMPTS; attempt++) {
    const agents = await readAllAgents(server, authorization);
    if (agents) {
      agents.delete(SERVER_AGENT_ID);
      return [...agents.values()];
    }
  }
  // An incomplete list would wrongly delete the skipped agents here
  throw new WazuhError("The agent list kept changing while it was being read. Try again.");
}

export interface WazuhPolicyScan {
  policy_id: string;
  name?: string;
  pass?: number;
  fail?: number;
  end_scan?: string;
  hash_file?: string;
}

export interface WazuhCheck {
  id: number;
  title?: string;
  description?: string;
  rationale?: string;
  remediation?: string;
  result?: string;
  compliance?: unknown;
}

const CHECKS = "configuration checks (sca:read)";

async function getAllItems<T>(server: WazuhServer, authorization: string, path: string): Promise<T[]> {
  const items: T[] = [];
  for (let total = 1; items.length < total;) {
    const query = new URLSearchParams({ offset: `${items.length}`, limit: `${PAGE_SIZE}` });
    const { status, body } = await requestJson(server, { method: "GET", path: `${path}?${query}`, authorization });
    // Wazuh has no results for a computer that never connected, for example
    if (status === 400 || status === 404 || (status === 200 && body?.error)) throw new WazuhAgentError("Wazuh has no configuration checks for this computer.");
    if (status !== 200) throw explainStatus(status, false, CHECKS);
    const page = body?.data as { affected_items?: T[]; total_affected_items?: number } | undefined;
    if (!Array.isArray(page?.affected_items) || typeof page.total_affected_items !== "number") throw new WazuhAgentError("Wazuh sent configuration checks that SentinelIQ cannot read.");
    items.push(...page.affected_items);
    total = page.total_affected_items;
    if (!page.affected_items.length && items.length < total) throw new WazuhAgentError("The configuration checks changed while they were being read.");
  }
  return items;
}

/** The latest result of every configuration policy on a computer. */
export const fetchPolicyScans = (server: WazuhServer, authorization: string, agentNumber: string) =>
  getAllItems<WazuhPolicyScan>(server, authorization, `/sca/${encodeURIComponent(agentNumber)}`);

export const fetchPolicyChecks = (server: WazuhServer, authorization: string, agentNumber: string, policyId: string) =>
  getAllItems<WazuhCheck>(server, authorization, `/sca/${encodeURIComponent(agentNumber)}/checks/${encodeURIComponent(policyId)}`);
