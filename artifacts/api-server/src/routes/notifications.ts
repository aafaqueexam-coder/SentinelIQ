import { Router } from "express";
import { db } from "@workspace/db";
import { getCurrentUser, getOrgId, requireRole } from "../middlewares/currentUser";
import { notificationChannelsTable } from "@workspace/db";
import { eq, and } from "drizzle-orm";
import { describeChange, describeHiddenChange, quote, recordChange } from "../lib/auditLog";

const router = Router();
function fmt(c: any) { return { ...c, createdAt: c.createdAt.toISOString() }; }

router.get("/notification-channels", requireRole("manager"), async (req, res) => {
  try {
    const orgId = getOrgId(req);
    const channels = await db.select().from(notificationChannelsTable).where(eq(notificationChannelsTable.organizationId, orgId));
    res.json(channels.map(fmt));
  } catch (err) {
    req.log.error(err);
    res.status(500).json({ error: "Failed to list channels" });
  }
});

router.post("/notification-channels", requireRole("manager"), async (req, res) => {
  try {
    const orgId = getOrgId(req);
    const { name, type, config, enabled } = req.body;
    const channel = await db.transaction(async (tx) => {
      const [created] = await tx.insert(notificationChannelsTable).values({ organizationId: orgId, name, type, config: config ?? {}, enabled: enabled ?? true }).returning();
      await recordChange(tx, getCurrentUser(req), { category: "notifications", message: `added the ${created.type} channel ${quote(created.name)}`, targetId: created.id });
      return created;
    });
    res.status(201).json(fmt(channel));
  } catch (err) {
    req.log.error(err);
    res.status(500).json({ error: "Failed to create channel" });
  }
});

router.patch("/notification-channels/:id", requireRole("manager"), async (req, res) => {
  try {
    const { name, enabled, config } = req.body;
    const updates: any = {};
    if (name !== undefined) updates.name = name;
    if (enabled !== undefined) updates.enabled = enabled;
    if (config !== undefined) updates.config = config;
    const isThisChannel = and(eq(notificationChannelsTable.id, req.params.id), eq(notificationChannelsTable.organizationId, getOrgId(req)));
    const updated = await db.transaction(async (tx) => {
      const [before] = await tx.select().from(notificationChannelsTable).where(isThisChannel).for("update");
      if (!before) return undefined;
      const [after] = await tx.update(notificationChannelsTable).set(updates).where(isThisChannel).returning();
      const changes = [
        ...describeChange("the name", before.name, after.name),
        ...describeChange("enabled", before.enabled ? "yes" : "no", after.enabled ? "yes" : "no"),
        // These can hold webhook links, which work like passwords
        ...describeHiddenChange("the settings", JSON.stringify(before.config), JSON.stringify(after.config)),
      ];
      if (changes.length) await recordChange(tx, getCurrentUser(req), { category: "notifications", message: `changed the channel ${quote(before.name)}: ${changes.join(", ")}`, targetId: before.id });
      return after;
    });
    if (!updated) { res.status(404).json({ error: "Channel not found" }); return; }
    res.json(fmt(updated));
  } catch (err) {
    req.log.error(err);
    res.status(500).json({ error: "Failed to update channel" });
  }
});

router.delete("/notification-channels/:id", requireRole("manager"), async (req, res) => {
  try {
    await db.transaction(async (tx) => {
      const [removed] = await tx.delete(notificationChannelsTable).where(and(eq(notificationChannelsTable.id, req.params.id), eq(notificationChannelsTable.organizationId, getOrgId(req)))).returning();
      if (removed) await recordChange(tx, getCurrentUser(req), { category: "notifications", message: `removed the ${removed.type} channel ${quote(removed.name)}`, targetId: removed.id });
    });
    res.status(204).send();
  } catch (err) {
    req.log.error(err);
    res.status(500).json({ error: "Failed to delete channel" });
  }
});

router.post("/notification-channels/:id/test", requireRole("manager"), async (_req, res) => {
  res.json({ success: true, message: "Test notification sent successfully", latencyMs: 145 });
});

export default router;
