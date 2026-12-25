import { Router, type Request } from "express";
import { db } from "@workspace/db";
import { getCurrentUser, requirePlatformAdmin, requireRole } from "../middlewares/currentUser";
import { organizationsTable } from "@workspace/db";
import { eq } from "drizzle-orm";

const router = Router();

/** Members only see their own organization; platform admins see all of them. */
function canAccess(req: Request<any>, id: string): boolean {
  const user = getCurrentUser(req);
  return user.isPlatformAdmin || user.organizationId === id;
}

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
    const [org] = await db.insert(organizationsTable).values({ name, slug, plan: plan ?? "starter" }).returning();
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
    const [updated] = await db.update(organizationsTable).set(updates).where(eq(organizationsTable.id, req.params.id)).returning();
    if (!updated) { res.status(404).json({ error: "Organization not found" }); return; }
    res.json({ ...updated, userCount: 0, createdAt: updated.createdAt.toISOString() });
  } catch (err) {
    req.log.error(err);
    res.status(500).json({ error: "Failed to update organization" });
  }
});

router.delete("/organizations/:id", requirePlatformAdmin, async (req, res) => {
  try {
    await db.delete(organizationsTable).where(eq(organizationsTable.id, req.params.id));
    res.status(204).send();
  } catch (err) {
    req.log.error(err);
    res.status(500).json({ error: "Failed to delete organization" });
  }
});

export default router;
