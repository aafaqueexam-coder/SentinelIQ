import { Router } from "express";
import { db } from "@workspace/db";
import { getCurrentUser, getOrgId, isRole, requireRole } from "../middlewares/currentUser";
import { usersTable } from "@workspace/db";
import { eq, and } from "drizzle-orm";
import { describeChange, displayName, recordChange } from "../lib/auditLog";

const router = Router();
function formatUser(u: any) {
  return { ...u, lastActiveAt: u.lastActiveAt?.toISOString() ?? null, createdAt: u.createdAt.toISOString() };
}

router.get("/users/me", async (req, res) => {
  const { record, role, organizationId, isPlatformAdmin } = getCurrentUser(req);
  res.json(formatUser({ ...record, role, organizationId, isPlatformAdmin }));
});

router.get("/users", async (req, res) => {
  try {
    const orgId = getOrgId(req);
    const users = await db.select().from(usersTable).where(eq(usersTable.organizationId, orgId));
    res.json(users.map(formatUser));
  } catch (err) {
    req.log.error(err);
    res.status(500).json({ error: "Failed to list users" });
  }
});

router.post("/users/invite", requireRole("admin"), async (req, res) => {
  try {
    const orgId = getOrgId(req);
    const { role = "analyst" } = req.body;
    const email = typeof req.body.email === "string" ? req.body.email.trim().toLowerCase() : "";
    if (!email.includes("@")) { res.status(400).json({ error: "A valid email is required" }); return; }
    if (!isRole(role)) { res.status(400).json({ error: "Unknown role" }); return; }
    const user = await db.transaction(async (tx) => {
      const [invited] = await tx.insert(usersTable).values({ id: crypto.randomUUID(), email, role, organizationId: orgId }).onConflictDoNothing().returning();
      if (invited) await recordChange(tx, getCurrentUser(req), { category: "people", message: `invited ${email} as ${role}`, targetId: invited.id });
      return invited;
    });
    if (!user) { res.status(409).json({ error: "This person has already been invited" }); return; }
    res.status(201).json(formatUser(user));
  } catch (err) {
    req.log.error(err);
    res.status(500).json({ error: "Failed to invite user" });
  }
});

router.patch("/users/:id", requireRole("admin"), async (req, res) => {
  try {
    const { role, name } = req.body;
    if (role && !isRole(role)) { res.status(400).json({ error: "Unknown role" }); return; }
    // Keeps at least one admin in every organization
    if (role && req.params.id === getCurrentUser(req).id) { res.status(400).json({ error: "You cannot change your own role" }); return; }
    const updates: any = {};
    if (role) updates.role = role;
    if (name) updates.name = name;
    const isThisUser = and(eq(usersTable.id, req.params.id), eq(usersTable.organizationId, getOrgId(req)));
    const updated = await db.transaction(async (tx) => {
      const [before] = await tx.select().from(usersTable).where(isThisUser).for("update");
      if (!before) return undefined;
      const [after] = await tx.update(usersTable).set(updates).where(isThisUser).returning();
      const changes = [...describeChange("the role", before.role, after.role), ...describeChange("the name", before.name, after.name)];
      if (changes.length) await recordChange(tx, getCurrentUser(req), { category: "people", message: `changed ${before.email}: ${changes.join(", ")}`, targetId: before.id });
      return after;
    });
    if (!updated) { res.status(404).json({ error: "User not found" }); return; }
    res.json(formatUser(updated));
  } catch (err) {
    req.log.error(err);
    res.status(500).json({ error: "Failed to update user" });
  }
});

router.delete("/users/:id", requireRole("admin"), async (req, res) => {
  try {
    if (req.params.id === getCurrentUser(req).id) { res.status(400).json({ error: "You cannot remove yourself" }); return; }
    await db.transaction(async (tx) => {
      const [removed] = await tx.delete(usersTable).where(and(eq(usersTable.id, req.params.id), eq(usersTable.organizationId, getOrgId(req)))).returning();
      if (!removed) return;
      const name = removed.name ? `${displayName(removed)} (${removed.email})` : removed.email;
      await recordChange(tx, getCurrentUser(req), { category: "people", message: `removed ${name}, who was ${removed.role}`, targetId: removed.id });
    });
    res.status(204).send();
  } catch (err) {
    req.log.error(err);
    res.status(500).json({ error: "Failed to remove user" });
  }
});

export default router;
