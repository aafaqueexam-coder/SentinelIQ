import { Router, type Request } from "express";
import { db } from "@workspace/db";
import { getCurrentUser, getOrgId } from "../middlewares/currentUser";
import { aiConversationsTable, aiMessagesTable, alertsTable, incidentsTable, vulnerabilitiesTable } from "@workspace/db";
import { eq, ne, and, desc, sql } from "drizzle-orm";
import { describeAIError, getAI } from "../lib/ai";

const router = Router();
const CHAT_MODEL = "gpt-5-mini";
const HISTORY_LENGTH = 10;
const MAX_MESSAGE_LENGTH = 10_000;
const MAX_TITLE_LENGTH = 60;

/** Nobody else can read a conversation, not even an admin. */
function isOwnConversation(req: Request<any>, id: string) {
  return and(
    eq(aiConversationsTable.id, id),
    eq(aiConversationsTable.organizationId, getOrgId(req)),
    eq(aiConversationsTable.userId, getCurrentUser(req).id),
  );
}

router.get("/ai/conversations", async (req, res) => {
  try {
    const orgId = getOrgId(req);
    const userId = getCurrentUser(req).id;
    const convos = await db.select().from(aiConversationsTable)
      .where(and(eq(aiConversationsTable.organizationId, orgId), eq(aiConversationsTable.userId, userId)))
      .orderBy(desc(aiConversationsTable.updatedAt)).limit(100);
    res.json(convos.map(c => ({ ...c, createdAt: c.createdAt.toISOString(), updatedAt: c.updatedAt.toISOString() })));
  } catch (err) {
    req.log.error(err);
    res.status(500).json({ error: "Failed to list conversations" });
  }
});

router.get("/ai/conversations/:id/messages", async (req, res) => {
  try {
    const [convo] = await db.select({ id: aiConversationsTable.id }).from(aiConversationsTable).where(isOwnConversation(req, req.params.id));
    if (!convo) { res.status(404).json({ error: "Conversation not found" }); return; }
    const messages = await db.select().from(aiMessagesTable)
      .where(eq(aiMessagesTable.conversationId, req.params.id))
      .orderBy(aiMessagesTable.createdAt);
    res.json(messages.map(m => ({ ...m, createdAt: m.createdAt.toISOString() })));
  } catch (err) {
    req.log.error(err);
    res.status(500).json({ error: "Failed to get messages" });
  }
});

router.delete("/ai/conversations/:id", async (req, res) => {
  try {
    const deleted = await db.transaction(async (tx) => {
      const [conversation] = await tx.delete(aiConversationsTable).where(isOwnConversation(req, req.params.id)).returning({ id: aiConversationsTable.id });
      if (conversation) await tx.delete(aiMessagesTable).where(eq(aiMessagesTable.conversationId, conversation.id));
      return conversation;
    });
    if (!deleted) { res.status(404).json({ error: "Conversation not found" }); return; }
    res.status(204).send();
  } catch (err) {
    req.log.error(err);
    res.status(500).json({ error: "Failed to delete the conversation" });
  }
});

async function countOpenWork(organizationId: string) {
  const [[alerts], [incidents], [vulnerabilities]] = await Promise.all([
    db.select({ count: sql<number>`count(*)::int` }).from(alertsTable)
      .where(and(eq(alertsTable.organizationId, organizationId), eq(alertsTable.status, "new"), eq(alertsTable.falsePositive, false))),
    db.select({ count: sql<number>`count(*)::int` }).from(incidentsTable)
      .where(and(eq(incidentsTable.organizationId, organizationId), ne(incidentsTable.status, "resolved"))),
    db.select({ count: sql<number>`count(*)::int` }).from(vulnerabilitiesTable)
      .where(and(eq(vulnerabilitiesTable.organizationId, organizationId), eq(vulnerabilitiesTable.severity, "critical"), eq(vulnerabilitiesTable.status, "open"))),
  ]);
  return { alerts: alerts.count, incidents: incidents.count, vulnerabilities: vulnerabilities.count };
}

/** Answers with the counts only when no AI is set up. */
async function answer(organizationId: string, message: string, conversationId?: string): Promise<{ content: string; aiModelUsed: string | null }> {
  const [open, ai] = await Promise.all([countOpenWork(organizationId), getAI(organizationId)]);
  if (!ai) {
    return {
      content: `I cannot answer questions yet, because no AI is set up. An administrator can add an \`OPENAI_API_KEY\` on the server.

What I can tell you is what is open right now:

- New alerts: **${open.alerts}**
- Active incidents: **${open.incidents}**
- Open critical vulnerabilities: **${open.vulnerabilities}**`,
      aiModelUsed: null,
    };
  }
  const latest = conversationId
    ? await db.select().from(aiMessagesTable).where(eq(aiMessagesTable.conversationId, conversationId))
      .orderBy(desc(aiMessagesTable.createdAt)).limit(HISTORY_LENGTH)
    : [];
  const content = await ai.ask(CHAT_MODEL, [
    {
      role: "system",
      content: ai.prompt`You are the AI assistant of SentinelIQ, a security operations website that collects alerts and vulnerabilities from Wazuh. You help security analysts investigate incidents, understand alerts, interpret MITRE ATT&CK techniques, and prioritize vulnerabilities.

This is all you know about the organization:
- New alerts: ${open.alerts}
- Active incidents: ${open.incidents}
- Open critical vulnerabilities: ${open.vulnerabilities}

You cannot see the alerts, incidents, vulnerabilities, computers or logs themselves, and you cannot change anything. When a question needs those details, say so, name the page to open (Alerts, Incidents, Vulnerabilities or Agents) and ask the person to paste what matters. Never invent findings. SentinelIQ does not measure compliance, so do not state compliance results.

Be concise, technically accurate, and actionable. Use markdown formatting for lists and code blocks.`,
    },
    ...latest.reverse().map((m) => ({ role: m.role as "user" | "assistant", content: ai.prompt`${m.content}` })),
    { role: "user", content: ai.prompt`${message}` },
  ]);
  return { content: content || "The AI returned no answer. Try asking in another way.", aiModelUsed: CHAT_MODEL };
}

router.post("/ai/chat", async (req, res) => {
  try {
    const organizationId = getOrgId(req);
    const message = typeof req.body.message === "string" ? req.body.message.trim() : "";
    if (!message || message.length > MAX_MESSAGE_LENGTH) {
      res.status(400).json({ error: `A message needs between 1 and ${MAX_MESSAGE_LENGTH.toLocaleString("en")} characters` });
      return;
    }
    const existingId: unknown = req.body.conversationId || undefined;
    if (existingId !== undefined) {
      const [conversation] = typeof existingId !== "string" ? [] : await db.select({ id: aiConversationsTable.id })
        .from(aiConversationsTable).where(isOwnConversation(req, existingId));
      if (!conversation) { res.status(404).json({ error: "Conversation not found" }); return; }
    }

    const askedAt = new Date();
    const { content, aiModelUsed } = await answer(organizationId, message, existingId as string | undefined);

    // Saved together, so a failed answer leaves no question behind
    const saved = await db.transaction(async (tx) => {
      const title = message.length > MAX_TITLE_LENGTH ? `${message.slice(0, MAX_TITLE_LENGTH)}…` : message;
      const [conversation] = existingId !== undefined
        ? await tx.update(aiConversationsTable).set({ messageCount: sql`message_count + 2`, updatedAt: new Date() })
          .where(isOwnConversation(req, existingId as string)).returning()
        : await tx.insert(aiConversationsTable).values({ organizationId, userId: getCurrentUser(req).id, title, messageCount: 2 }).returning();
      // Deleted while the AI was answering
      if (!conversation) return undefined;
      const [, reply] = await tx.insert(aiMessagesTable).values([
        { conversationId: conversation.id, organizationId, role: "user", content: message, createdAt: askedAt },
        { conversationId: conversation.id, organizationId, role: "assistant", content, aiModelUsed, createdAt: new Date(Math.max(Date.now(), askedAt.getTime() + 1)) },
      ]).returning();
      return reply;
    });
    if (!saved) { res.status(404).json({ error: "Conversation not found" }); return; }
    res.json({ ...saved, createdAt: saved.createdAt.toISOString() });
  } catch (err) {
    const problem = describeAIError(err);
    if (problem) {
      req.log.warn({ err }, "OpenAI request failed");
      res.status(502).json({ error: problem });
      return;
    }
    req.log.error(err);
    res.status(500).json({ error: "Failed to process message" });
  }
});

export default router;
