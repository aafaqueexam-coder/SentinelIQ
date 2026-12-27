import { Router } from "express";
import { db } from "@workspace/db";
import { getCurrentUser, getOrgId, type CurrentUser } from "../middlewares/currentUser";
import { displayName, quote, recordChange } from "../lib/auditLog";
import { queueIncident } from "../lib/notificationQueue";
import { moveAlerts } from "../lib/incidentAlerts";
import { incidentsTable, incidentNotesTable, usersTable, type Incident } from "@workspace/db";
import { eq, and, sql, desc } from "drizzle-orm";

const router = Router();
const STATUSES = ["open", "investigating", "resolved"];
const PRIORITIES = ["critical", "high", "medium", "low"];
const MAX_NOTE_LENGTH = 10_000;

/** A problem with the request whose message can be shown to the person. */
class InvalidRequestError extends Error {}

function formatIncident(incident: Incident) {
  return {
    ...incident,
    createdAt: incident.createdAt.toISOString(),
    updatedAt: incident.updatedAt.toISOString(),
    resolvedAt: incident.resolvedAt?.toISOString() ?? null,
  };
}

function requireOneOf(value: unknown, allowed: string[], label: string): void {
  if (value !== undefined && !allowed.includes(value as string)) {
    throw new InvalidRequestError(`${label} must be one of: ${allowed.join(", ")}`);
  }
}

function requireTitle(value: unknown): void {
  if (typeof value !== "string" || !value.trim()) throw new InvalidRequestError("A title is required");
}

/** The columns for a new assignee. An empty id means nobody. */
async function findAssignee(organizationId: string, assigneeId: unknown): Promise<Pick<Incident, "assigneeId" | "assigneeName">> {
  if (assigneeId === null || assigneeId === "") return { assigneeId: null, assigneeName: null };
  const [user] = typeof assigneeId !== "string" ? [] : await db.select().from(usersTable)
    .where(and(eq(usersTable.id, assigneeId), eq(usersTable.organizationId, organizationId)));
  // Invited people get a new id when they first sign in, which would break the link
  if (!user?.id.startsWith("user_")) throw new InvalidRequestError("Choose someone from your organization who has signed in");
  if (user.role === "auditor") throw new InvalidRequestError("Auditors cannot be assigned, because they can only read");
  return { assigneeId: user.id, assigneeName: displayName(user) };
}

function describeChanges(before: Incident, after: Partial<Incident>): string | null {
  const changes: string[] = [];
  if (after.status && after.status !== before.status) changes.push(`changed the status from ${before.status} to ${after.status}`);
  if (after.priority && after.priority !== before.priority) changes.push(`changed the priority from ${before.priority} to ${after.priority}`);
  if (after.assigneeId !== undefined && after.assigneeId !== before.assigneeId) {
    changes.push(after.assigneeId ? `assigned it to ${after.assigneeName}` : "removed the assignee");
  }
  if (after.title !== undefined && after.title !== before.title) changes.push("edited the title");
  if (after.description !== undefined && after.description !== (before.description ?? "")) changes.push("edited the description");
  return changes.length ? changes.join(", ") : null;
}

function historyEntry(user: CurrentUser, incidentId: string, content: string) {
  return {
    incidentId, organizationId: user.organizationId, type: "change", content,
    authorId: user.id, authorName: displayName(user.record),
  };
}

router.get("/incidents", async (req, res) => {
  try {
    const orgId = getOrgId(req);
    const { status, priority } = req.query as Record<string, string>;
    const limit = Math.min(Math.max(parseInt(req.query.limit as string) || 20, 1), 200);
    const offset = Math.max(parseInt(req.query.offset as string) || 0, 0);
    const conditions = [eq(incidentsTable.organizationId, orgId)];
    if (status) conditions.push(eq(incidentsTable.status, status));
    if (priority) conditions.push(eq(incidentsTable.priority, priority));
    const [items, [{ total }]] = await Promise.all([
      db.select().from(incidentsTable).where(and(...conditions)).orderBy(desc(incidentsTable.createdAt), desc(incidentsTable.id)).limit(limit).offset(offset),
      db.select({ total: sql<number>`count(*)::int` }).from(incidentsTable).where(and(...conditions)),
    ]);
    res.json({ items: items.map(formatIncident), total, offset, limit });
  } catch (err) {
    req.log.error(err);
    res.status(500).json({ error: "Failed to list incidents" });
  }
});

router.get("/incidents/stats", async (req, res) => {
  try {
    const orgId = getOrgId(req);
    const [row] = await db.select({
      open: sql<number>`count(*) filter (where status='open')::int`,
      investigating: sql<number>`count(*) filter (where status='investigating')::int`,
      resolved: sql<number>`count(*) filter (where status='resolved')::int`,
      total: sql<number>`count(*)::int`,
    }).from(incidentsTable).where(eq(incidentsTable.organizationId, orgId));
    res.json({ open: row?.open ?? 0, investigating: row?.investigating ?? 0, resolved: row?.resolved ?? 0, total: row?.total ?? 0, avgResolutionHours: null });
  } catch (err) {
    req.log.error(err);
    res.status(500).json({ error: "Failed to get incident stats" });
  }
});

router.post("/incidents", async (req, res) => {
  try {
    const orgId = getOrgId(req);
    const { title, description, priority } = req.body;
    requireTitle(title);
    requireOneOf(priority, PRIORITIES, "Priority");
    const assignee = await findAssignee(orgId, req.body.assigneeId ?? null);
    const alertIds: unknown = req.body.alertIds ?? [];
    if (!Array.isArray(alertIds) || !alertIds.every((id) => typeof id === "string")) {
      res.status(400).json({ error: "alertIds must be a list of alert ids" });
      return;
    }
    const incident = await db.transaction(async (tx) => {
      const [created] = await tx.insert(incidentsTable).values({
        organizationId: orgId, title, description, priority: priority ?? "medium", ...assignee,
      }).returning();
      await tx.insert(incidentNotesTable).values(historyEntry(getCurrentUser(req), created.id, "created the incident"));
      const alertCount = alertIds.length ? await moveAlerts(tx, orgId, alertIds, created.id) : 0;
      const withAlerts = alertCount ? ` with ${alertCount} ${alertCount === 1 ? "alert" : "alerts"}` : "";
      await recordChange(tx, getCurrentUser(req), { category: "incidents", message: `created the incident ${quote(title)}${withAlerts}`, targetId: created.id });
      await queueIncident(tx, created);
      return { ...created, alertCount };
    });
    res.status(201).json(formatIncident(incident));
  } catch (err) {
    if (err instanceof InvalidRequestError) { res.status(400).json({ error: err.message }); return; }
    req.log.error(err);
    res.status(500).json({ error: "Failed to create incident" });
  }
});

router.get("/incidents/:id", async (req, res) => {
  try {
    const [incident] = await db.select().from(incidentsTable).where(and(eq(incidentsTable.id, req.params.id), eq(incidentsTable.organizationId, getOrgId(req))));
    if (!incident) { res.status(404).json({ error: "Incident not found" }); return; }
    res.json(formatIncident(incident));
  } catch (err) {
    req.log.error(err);
    res.status(500).json({ error: "Failed to get incident" });
  }
});

router.patch("/incidents/:id", async (req, res) => {
  try {
    const orgId = getOrgId(req);
    const { title, description, status, priority, assigneeId } = req.body;
    if (title !== undefined) requireTitle(title);
    if (description !== undefined && typeof description !== "string") throw new InvalidRequestError("The description must be text");
    requireOneOf(status, STATUSES, "Status");
    requireOneOf(priority, PRIORITIES, "Priority");
    const updates: Partial<Incident> = {
      title: title?.trim(), description: description?.trim(), status, priority,
      ...(assigneeId !== undefined && (await findAssignee(orgId, assigneeId))),
    };
    const isThisIncident = and(eq(incidentsTable.id, req.params.id), eq(incidentsTable.organizationId, orgId));
    const updated = await db.transaction(async (tx) => {
      const [before] = await tx.select().from(incidentsTable).where(isThisIncident).for("update");
      if (!before) return undefined;
      const change = describeChanges(before, updates);
      if (!change) return before;
      if (status && status !== before.status) updates.resolvedAt = status === "resolved" ? new Date() : null;
      const [after] = await tx.update(incidentsTable).set(updates).where(isThisIncident).returning();
      await tx.insert(incidentNotesTable).values(historyEntry(getCurrentUser(req), before.id, change));
      await recordChange(tx, getCurrentUser(req), { category: "incidents", message: `${change} (incident ${quote(before.title)})`, targetId: before.id });
      return after;
    });
    if (!updated) { res.status(404).json({ error: "Incident not found" }); return; }
    res.json(formatIncident(updated));
  } catch (err) {
    if (err instanceof InvalidRequestError) { res.status(400).json({ error: err.message }); return; }
    req.log.error(err);
    res.status(500).json({ error: "Failed to update incident" });
  }
});

router.post("/incidents/:id/notes", async (req, res) => {
  try {
    const content = typeof req.body.content === "string" ? req.body.content.trim() : "";
    if (!content || content.length > MAX_NOTE_LENGTH) {
      res.status(400).json({ error: `A note needs between 1 and ${MAX_NOTE_LENGTH.toLocaleString("en")} characters` });
      return;
    }
    const user = getCurrentUser(req);
    const [incident] = await db.select({ title: incidentsTable.title }).from(incidentsTable)
      .where(and(eq(incidentsTable.id, req.params.id), eq(incidentsTable.organizationId, user.organizationId)));
    if (!incident) { res.status(404).json({ error: "Incident not found" }); return; }
    const note = await db.transaction(async (tx) => {
      const [added] = await tx.insert(incidentNotesTable).values({
        incidentId: req.params.id, organizationId: user.organizationId, content, authorId: user.id, authorName: displayName(user.record),
      }).returning();
      await recordChange(tx, user, { category: "incidents", message: `added a note to the incident ${quote(incident.title)}`, targetId: req.params.id });
      return added;
    });
    res.status(201).json({ ...note, createdAt: note.createdAt.toISOString() });
  } catch (err) {
    req.log.error(err);
    res.status(500).json({ error: "Failed to add note" });
  }
});

router.get("/incidents/:id/timeline", async (req, res) => {
  try {
    const notes = await db.select().from(incidentNotesTable).where(and(eq(incidentNotesTable.incidentId, req.params.id), eq(incidentNotesTable.organizationId, getOrgId(req)))).orderBy(incidentNotesTable.createdAt);
    res.json(notes.map(n => ({ id: n.id, type: n.type, message: n.content, timestamp: n.createdAt.toISOString(), authorName: n.authorName })));
  } catch (err) {
    req.log.error(err);
    res.status(500).json({ error: "Failed to get timeline" });
  }
});

export default router;
