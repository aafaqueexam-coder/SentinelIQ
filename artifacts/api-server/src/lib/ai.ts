import { alertsTable, db, organizationsTable, usersTable, wazuhAgentsTable, wazuhConnectionsTable } from "@workspace/db";
import { eq } from "drizzle-orm";
import { isIP } from "node:net";
import OpenAI from "openai";
import { Redactor, type KnownNames } from "./redactor";

/** Someone is waiting for the answer. */
const OPENAI_TIMEOUT_MS = 60_000;
/** Models on an ordinary computer are much slower. */
const OWN_SERVER_TIMEOUT_MS = 5 * 60_000;
const OPENAI_MODELS = { chat: "gpt-5-mini", analysis: "gpt-4o-mini" };

type Purpose = keyof typeof OPENAI_MODELS;

interface Settings {
  /** Shown in error messages. */
  service: string;
  keyVariable: string;
  models: Record<Purpose, string>;
  options: ConstructorParameters<typeof OpenAI>[0];
}

function loadSettings(): Settings | null {
  const { AI_BASE_URL, AI_API_KEY, AI_MODEL, OPENAI_API_KEY } = process.env;
  const models = AI_MODEL ? { chat: AI_MODEL, analysis: AI_MODEL } : OPENAI_MODELS;
  if (AI_BASE_URL) {
    if (!/^https?:\/\//.test(AI_BASE_URL) || !URL.canParse(AI_BASE_URL)) throw new Error("AI_BASE_URL must be an address such as http://localhost:11434/v1");
    if (!AI_MODEL) throw new Error("AI_MODEL must name the model to use on the server in AI_BASE_URL");
    return {
      service: "The AI server", keyVariable: "AI_API_KEY", models,
      // Never sends the OpenAI key to another server. The library needs some value.
      options: { baseURL: AI_BASE_URL, apiKey: AI_API_KEY || "none", timeout: OWN_SERVER_TIMEOUT_MS, maxRetries: 0 },
    };
  }
  if (!OPENAI_API_KEY) return null;
  return { service: "OpenAI", keyVariable: "OPENAI_API_KEY", models, options: { apiKey: OPENAI_API_KEY, timeout: OPENAI_TIMEOUT_MS, maxRetries: 1 } };
}

// Read once at startup so that a mistake stops the server instead of failing later
const settings = loadSettings();

const EXPLANATION =
  "Sensitive values were replaced with placeholders such as COMPUTER_1, USER_1, INTERNAL_IP_1 or EXTERNAL_IP_1. " +
  "The same placeholder always means the same value. Write placeholders exactly as given, and never guess what they stand for.";

/** Text that is safe to send. Only made by AI.prompt, so nothing is sent unredacted by accident. */
class Prompt {
  constructor(readonly text: string) {}
}

class UnreadableAnswerError extends Error {}

class PublicValue {
  constructor(readonly value: string | null | undefined) {}
}

/** Marks a value that is not redacted. Only for public facts, such as package versions that look like IP addresses. */
export const isPublic = (value: string | null | undefined) => new PublicValue(value);

class AI {
  private readonly client: OpenAI;

  constructor(private readonly models: Settings["models"], options: Settings["options"], private readonly redactor: Redactor) {
    this.client = new OpenAI(options);
  }

  getModel(purpose: Purpose): string {
    return this.models[purpose];
  }

  /** Redacts every inserted value. The fixed text around them is sent as it is. */
  prompt(fixed: TemplateStringsArray, ...values: unknown[]): Prompt {
    return new Prompt(fixed.reduce((text, part, i) => text + this.format(values[i - 1]) + part));
  }

  async ask(purpose: Purpose, messages: { role: "system" | "user" | "assistant"; content: Prompt }[]): Promise<string | null> {
    const answer = await this.send(purpose, messages, false);
    return answer && this.redactor.restore(answer);
  }

  /** The answer is parsed before the real values are put back, because those could break the JSON. */
  async askForJson(messages: { role: "system" | "user"; content: Prompt }[]): Promise<any> {
    const answer = (await this.send("analysis", messages, true)) ?? "{}";
    let parsed: unknown;
    try {
      // Smaller models often wrap JSON in a code block
      parsed = JSON.parse(/^```(?:json)?\s*([\s\S]*?)\s*```$/.exec(answer)?.[1] ?? answer);
    } catch {
      throw new UnreadableAnswerError("The AI did not answer with JSON");
    }
    return this.redactor.restore(parsed);
  }

  private async send(purpose: Purpose, messages: { role: "system" | "user" | "assistant"; content: Prompt }[], json: boolean) {
    const completion = await this.client.chat.completions.create({
      model: this.models[purpose],
      messages: [
        { role: "system", content: EXPLANATION },
        ...messages.map(({ role, content }) => ({ role, content: content.text })),
      ],
      ...(json && { response_format: { type: "json_object" as const } }),
    });
    // Some models write down their thoughts first
    return completion.choices[0]?.message.content?.replace(/^\s*<think>[\s\S]*?<\/think>/, "").trim() ?? null;
  }

  private format(value: unknown): string {
    if (value instanceof PublicValue) return String(value.value ?? "N/A");
    const redacted = this.redactor.redactValue(value ?? "N/A");
    return typeof redacted === "object" ? JSON.stringify(redacted, null, 2) : String(redacted);
  }
}

/** Returns null when no AI is set up. */
export async function getAI(orgId: string): Promise<AI | null> {
  if (!settings) return null;
  return new AI(settings.models, settings.options, new Redactor(await findKnownNames(orgId)));
}

/** Smaller models do not always answer in the requested form. */
export const asText = (value: unknown): string =>
  typeof value === "string" ? value : value === undefined || value === null ? "" : Array.isArray(value) ? value.map(asText).join("\n") : typeof value === "object" ? Object.values(value).map(asText).join(": ") : String(value);

export const asList = (value: unknown): string[] =>
  (Array.isArray(value) ? value : [value]).map(asText).filter((item) => item !== "");

/** Keeps the expected fields only: texts as text and lists as lists. */
export function readFields<Text extends string, List extends string>(answer: unknown, fields: { texts: Text[]; lists: List[] }): Partial<Record<Text, string> & Record<List, string[]>> {
  const given = (typeof answer === "object" && answer !== null ? answer : {}) as Record<string, unknown>;
  const texts = fields.texts.flatMap((name) => asText(given[name]) ? [[name, asText(given[name])]] : []);
  const lists = fields.lists.flatMap((name) => given[name] === undefined ? [] : [[name, asList(given[name])]]);
  if (texts.length + lists.length === 0) throw new UnreadableAnswerError("The AI answered without any of the requested fields");
  return Object.fromEntries([...texts, ...lists]);
}

/** Explains a failed request to the AI, or returns null for other errors. */
export function describeAIError(err: unknown): string | null {
  if (!settings) return null;
  const { service, keyVariable, models } = settings;
  if (err instanceof UnreadableAnswerError) return "The AI gave an answer that SentinelIQ cannot read. Try again. If it keeps happening, a larger model may help.";
  if (!(err instanceof OpenAI.APIError)) return null;
  if (err instanceof OpenAI.APIConnectionError) return `${service} did not answer in time or could not be reached. Try again later.`;
  if (err.status === 401 || err.status === 403) return `${service} refused the key. Ask your administrator to check ${keyVariable}.`;
  if (err.status === 404) return `${service} does not have the model ${[...new Set(Object.values(models))].join(" or ")}. Ask your administrator to check it.`;
  if (err.status === 429) return `The limit of ${service.replace("The", "the")} was reached or the account has no credit left. Try again later or ask your administrator.`;
  return `${service} could not answer this. Try again later.`;
}

async function findKnownNames(orgId: string): Promise<KnownNames> {
  const [agents, alertAgents, users, organizations, connections] = await Promise.all([
    db.select({ name: wazuhAgentsTable.name }).from(wazuhAgentsTable).where(eq(wazuhAgentsTable.organizationId, orgId)),
    // Includes the Wazuh server itself and agents that were removed since
    db.selectDistinct({ name: alertsTable.agentName }).from(alertsTable).where(eq(alertsTable.organizationId, orgId)),
    db.select({ name: usersTable.name, email: usersTable.email }).from(usersTable).where(eq(usersTable.organizationId, orgId)),
    db.select({ name: organizationsTable.name }).from(organizationsTable).where(eq(organizationsTable.id, orgId)),
    db.select({ apiUrl: wazuhConnectionsTable.apiUrl, indexerUrl: wazuhConnectionsTable.indexerUrl })
      .from(wazuhConnectionsTable).where(eq(wazuhConnectionsTable.organizationId, orgId)),
  ]);
  const wazuhHosts = connections.flatMap(({ apiUrl, indexerUrl }) => [apiUrl, indexerUrl])
    .flatMap((url) => (url && URL.canParse(url) ? [new URL(url).hostname] : []))
    .filter((host) => host !== "localhost" && !isIP(host.replace(/^\[|\]$/g, "")));
  return {
    computers: [...agents, ...alertAgents].map(({ name }) => name),
    users: users.flatMap(({ name }) => name ?? []),
    organizations: organizations.map(({ name }) => name),
    domains: [...users.flatMap(({ email }) => email.split("@")[1] ?? []), ...wazuhHosts],
  };
}
