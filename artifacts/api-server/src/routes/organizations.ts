import { Router, type Request } from "express";
import { db } from "@workspace/db";
import { getCurrentUser, requirePlatformAdmin, requireRole } from "../middlewares/currentUser";
import { organizationsTable } from "@workspace/db";
import { eq } from "drizzle-orm";
import { describeChange, quote, recordChange } from "../lib/auditLog";

const router = Router();

/** Members only see their own organization; platform admins see all of them. */
function canAccess(req: Request<any>, id: string): boolean {
  const user = getCurrentUser(req);
  return user.isPlatformAdmin || user.organizationId === id;
}

/** The organization that is changed, which can be another one than the person's own. */
const actingIn = (req: Request<any>, organizationId: string) => ({ ...getCurrentUser(req), organizationId });

router.get("/organizations", async (req, res) => {
  try {
    const orgs = await db.select().from(organizationsTable);
    res.json(orgs.filter(o => canAccess(req, o.id)).map(o => ({ ...o, userCount: 0, createdAt: o.createdAt.toISOString() })));
  } catch (err) {
    req.log.error(err);
    res.status(500).json({ error: "Failed to list organizations" });
  }
});

router.post("/organizations", requirePlatformAdmin, async (req, res) => {
  try {
    const { name, plan } = req.body;
    const slug = name.toLowerCase().replace(/\s+/g, "-").replace(/[^a-z0-9-]/g, "");
    const org = await db.transaction(async (tx) => {
      const [created] = await tx.insert(organizationsTable).values({ name, slug, plan: plan ?? "starter" }).returning();
      await recordChange(tx, actingIn(req, created.id), { category: "settings", message: `created the organization ${quote(name)}`, targetId: created.id });
      return created;
    });
    res.status(201).json({ ...org, userCount: 0, createdAt: org.createdAt.toISOString() });
  } catch (err) {
    req.log.error(err);
    res.status(500).json({ error: "Failed to create organization" });
  }
});

router.get("/organizations/:id", async (req, res) => {
  try {
    if (!canAccess(req, req.params.id)) { res.status(404).json({ error: "Organization not found" }); return; }
    const [org] = await db.select().from(organizationsTable).where(eq(organizationsTable.id, req.params.id));
    if (!org) { res.status(404).json({ error: "Organization not found" }); return; }
    res.json({ ...org, userCount: 0, createdAt: org.createdAt.toISOString() });
  } catch (err) {
    req.log.error(err);
    res.status(500).json({ error: "Failed to get organization" });
  }
});

router.patch("/organizations/:id", requireRole("admin"), async (req, res) => {
  try {
    if (!canAccess(req, req.params.id)) { res.status(404).json({ error: "Organization not found" }); return; }
    const { name, plan } = req.body;
    const updates: any = {};
    if (name) updates.name = name;
    if (plan) updates.plan = plan;
    const isThisOrganization = eq(organizationsTable.id, String(req.params.id));
    const updated = await db.transaction(async (tx) => {
      const [before] = await tx.select().from(organizationsTable).where(isThisOrganization).for("update");
      if (!before) return undefined;
      const [after] = await tx.update(organizationsTable).set(updates).where(isThisOrganization).returning();
      const changes = [...describeChange("the name", before.name, after.name), ...describeChange("the plan", before.plan, after.plan)];
      if (changes.length) await recordChange(tx, actingIn(req, before.id), { category: "settings", message: `changed the organization: ${changes.join(", ")}`, targetId: before.id });
      return after;
    });
    if (!updated) { res.status(404).json({ error: "Organization not found" }); return; }
    res.json({ ...updated, userCount: 0, createdAt: updated.createdAt.toISOString() });
  } catch (err) {
    req.log.error(err);
    res.status(500).json({ error: "Failed to update organization" });
  }
});

router.delete("/organizations/:id", requirePlatformAdmin, async (req, res) => {
  try {
    await db.transaction(async (tx) => {
      const [removed] = await tx.delete(organizationsTable).where(eq(organizationsTable.id, String(req.params.id))).returning();
      // Kept with the person's own organization, because nobody can open the deleted one
      if (removed) await recordChange(tx, actingIn(req, getCurrentUser(req).record.organizationId ?? removed.id), { category: "settings", message: `deleted the organization ${quote(removed.name)}`, targetId: removed.id });
    });
    res.status(204).send();
  } catch (err) {
    req.log.error(err);
    res.status(500).json({ error: "Failed to delete organization" });
  }
});

export default router;
