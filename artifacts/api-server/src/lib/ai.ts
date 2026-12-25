import { alertsTable, db, organizationsTable, usersTable, wazuhAgentsTable, wazuhConnectionsTable } from "@workspace/db";
import { eq } from "drizzle-orm";
import { isIP } from "node:net";
import OpenAI from "openai";
import { Redactor, type KnownNames } from "./redactor";

const EXPLANATION =
  "Sensitive values were replaced with placeholders such as COMPUTER_1, USER_1, INTERNAL_IP_1 or EXTERNAL_IP_1. " +
  "The same placeholder always means the same value. Write placeholders exactly as given, and never guess what they stand for.";

/** Text that is safe to send. Only made by AI.prompt, so nothing is sent unredacted by accident. */
class Prompt {
  constructor(readonly text: string) {}
}

class PublicValue {
  constructor(readonly value: string | null | undefined) {}
}

/** Marks a value that is not redacted. Only for public facts, such as package versions that look like IP addresses. */
export const isPublic = (value: string | null | undefined) => new PublicValue(value);

class AI {
  constructor(private readonly client: OpenAI, private readonly redactor: Redactor) {}

  /** Redacts every inserted value. The fixed text around them is sent as it is. */
  prompt(fixed: TemplateStringsArray, ...values: unknown[]): Prompt {
    return new Prompt(fixed.reduce((text, part, i) => text + this.format(values[i - 1]) + part));
  }

  async ask(model: string, messages: { role: "system" | "user" | "assistant"; content: Prompt }[]): Promise<string | null> {
    const answer = await this.send(model, messages, false);
    return answer && this.redactor.restore(answer);
  }

  /** The answer is parsed before the real values are put back, because those could break the JSON. */
  async askForJson(model: string, messages: { role: "system" | "user"; content: Prompt }[]): Promise<any> {
    return this.redactor.restore(JSON.parse((await this.send(model, messages, true)) ?? "{}"));
  }

  private async send(model: string, messages: { role: "system" | "user" | "assistant"; content: Prompt }[], json: boolean) {
    const completion = await this.client.chat.completions.create({
      model,
      messages: [
        { role: "system", content: EXPLANATION },
        ...messages.map(({ role, content }) => ({ role, content: content.text })),
      ],
      ...(json && { response_format: { type: "json_object" as const } }),
    });
    return completion.choices[0].message.content;
  }

  private format(value: unknown): string {
    if (value instanceof PublicValue) return String(value.value ?? "N/A");
    const redacted = this.redactor.redactValue(value ?? "N/A");
    return typeof redacted === "object" ? JSON.stringify(redacted, null, 2) : String(redacted);
  }
}

/** Returns null when no OpenAI key is set. */
export async function getAI(orgId: string): Promise<AI | null> {
  if (!process.env.OPENAI_API_KEY) return null;
  return new AI(new OpenAI({ apiKey: process.env.OPENAI_API_KEY }), new Redactor(await findKnownNames(orgId)));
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
