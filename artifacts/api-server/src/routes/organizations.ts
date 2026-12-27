import { Router, type Request, type Response } from "express";
import { db, organizationsTable, usersTable, type Organization } from "@workspace/db";
import { eq } from "drizzle-orm";
import { describeChange, quote, recordChange } from "../lib/auditLog";
import { DEFAULT_ORG_ID, describeContents, ensureDefaultOrganization } from "../lib/organizations";
import { getCurrentUser, requirePlatformAdmin, requireRole } from "../middlewares/currentUser";

const router = Router();
const MAX_NAME_LENGTH = 100;

/** A problem with the request whose message can be shown to the person. */
class InvalidRequestError extends Error {}

/** Members only see their own organization; platform admins see all of them. */
function canAccess(req: Request<any>, id: string): boolean {
  const user = getCurrentUser(req);
  return user.isPlatformAdmin || user.organizationId === id;
}

/** The organization that is changed, which can be another one than the person's own. */
const actingIn = (req: Request<any>, organizationId: string) => ({ ...getCurrentUser(req), organizationId });

const format = async (organization: Organization) => ({
  ...organization,
  userCount: await db.$count(usersTable, eq(usersTable.organizationId, organization.id)),
  createdAt: organization.createdAt.toISOString(),
});

function readName(value: unknown): string {
  const name = typeof value === "string" ? value.trim() : "";
  if (!name || name.length > MAX_NAME_LENGTH) throw new InvalidRequestError(`A name needs between 1 and ${MAX_NAME_LENGTH} characters`);
  return name;
}

function readPlan(value: unknown): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string" || !value) throw new InvalidRequestError("The plan must be text");
  return value;
}

function handleError(err: unknown, req: Request<any>, res: Response, message: string): void {
  if (err instanceof InvalidRequestError) { res.status(400).json({ error: err.message }); return; }
  req.log.error(err);
  res.status(500).json({ error: message });
}

router.get("/organizations", async (req, res) => {
  try {
    await ensureDefaultOrganization();
    const { isPlatformAdmin, organizationId } = getCurrentUser(req);
    const organizations = await db.select().from(organizationsTable)
      .where(isPlatformAdmin ? undefined : eq(organizationsTable.id, organizationId)).orderBy(organizationsTable.name, organizationsTable.id);
    res.json(await Promise.all(organizations.map(format)));
  } catch (err) {
    handleError(err, req, res, "Failed to list organizations");
  }
});

router.post("/organizations", requirePlatformAdmin, async (req, res) => {
  try {
    const name = readName(req.body.name);
    const plan = readPlan(req.body.plan);
    const id = crypto.randomUUID();
    const slug = name.toLowerCase().replace(/\s+/g, "-").replace(/[^a-z0-9-]/g, "");
    const organization = await db.transaction(async (tx) => {
      const insert = (uniqueSlug: string) => tx.insert(organizationsTable).values({ id, name, slug: uniqueSlug, plan }).onConflictDoNothing().returning();
      // Other names can lead to the same slug, and names in other scripts to none
      const [created] = await insert(slug || id);
      const [saved] = created ? [created] : await insert(`${slug}-${id}`);
      await recordChange(tx, actingIn(req, id), { category: "settings", message: `created the organization ${quote(name)}`, targetId: id });
      return saved;
    });
    res.status(201).json(await format(organization));
  } catch (err) {
    handleError(err, req, res, "Failed to create organization");
  }
});

router.get("/organizations/:id", async (req, res) => {
  try {
    if (!canAccess(req, req.params.id)) { res.status(404).json({ error: "Organization not found" }); return; }
    if (req.params.id === DEFAULT_ORG_ID) await ensureDefaultOrganization();
    const [organization] = await db.select().from(organizationsTable).where(eq(organizationsTable.id, req.params.id));
    if (!organization) { res.status(404).json({ error: "Organization not found" }); return; }
    res.json(await format(organization));
  } catch (err) {
    handleError(err, req, res, "Failed to get organization");
  }
});

router.patch("/organizations/:id", requireRole("admin"), async (req: Request<{ id: string }>, res) => {
  try {
    if (!canAccess(req, req.params.id)) { res.status(404).json({ error: "Organization not found" }); return; }
    const updates = { name: req.body.name === undefined ? undefined : readName(req.body.name), plan: readPlan(req.body.plan) };
    if (req.params.id === DEFAULT_ORG_ID) await ensureDefaultOrganization();
    const isThisOrganization = eq(organizationsTable.id, req.params.id);
    const updated = await db.transaction(async (tx) => {
      const [before] = await tx.select().from(organizationsTable).where(isThisOrganization).for("update");
      if (!before) return undefined;
      const [after] = await tx.update(organizationsTable).set(updates).where(isThisOrganization).returning();
      const changes = [...describeChange("the name", before.name, after.name), ...describeChange("the plan", before.plan, after.plan)];
      if (changes.length) await recordChange(tx, actingIn(req, before.id), { category: "settings", message: `changed the organization: ${changes.join(", ")}`, targetId: before.id });
      return after;
    });
    if (!updated) { res.status(404).json({ error: "Organization not found" }); return; }
    res.json(await format(updated));
  } catch (err) {
    handleError(err, req, res, "Failed to update organization");
  }
});

/** Only empty ones, because nobody could open what is left behind. */
router.delete("/organizations/:id", requirePlatformAdmin, async (req: Request<{ id: string }>, res) => {
  try {
    const { id } = req.params;
    if (id === DEFAULT_ORG_ID) throw new InvalidRequestError("The default organization cannot be deleted");
    await db.transaction(async (tx) => {
      const [removed] = await tx.delete(organizationsTable).where(eq(organizationsTable.id, id)).returning();
      if (!removed) return;
      const contents = await describeContents(tx, id);
      if (contents) throw new InvalidRequestError(`Only an empty organization can be deleted. This one still has ${contents}.`);
      // Kept with the person's own organization, because nobody can open the deleted one
      await recordChange(tx, actingIn(req, getCurrentUser(req).record.organizationId ?? id), { category: "settings", message: `deleted the organization ${quote(removed.name)}`, targetId: id });
    });
    res.status(204).send();
  } catch (err) {
    handleError(err, req, res, "Failed to delete organization");
  }
});

export default router;
