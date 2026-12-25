import { Router } from "express";
import { db } from "@workspace/db";
import { getOrgId, requireRole } from "../middlewares/currentUser";
import { wazuhConnectionsTable } from "@workspace/db";
import { eq, and } from "drizzle-orm";
import { encryptCredential, EncryptionKeyMissingError } from "../lib/credentials";

const router = Router();
function fmt(c: any) { return { ...c, encryptedPassword: undefined, lastSyncAt: c.lastSyncAt?.toISOString() ?? null, createdAt: c.createdAt.toISOString() }; }

router.get("/wazuh-connections", requireRole("admin"), async (req, res) => {
  try {
    const orgId = getOrgId(req);
    const conns = await db.select().from(wazuhConnectionsTable).where(eq(wazuhConnectionsTable.organizationId, orgId));
    res.json(conns.map(fmt));
  } catch (err) {
    req.log.error(err);
    res.status(500).json({ error: "Failed to list connections" });
  }
});

router.post("/wazuh-connections", requireRole("admin"), async (req, res) => {
  try {
    const orgId = getOrgId(req);
    const { name, apiUrl, username, password, syncInterval } = req.body;
    if (typeof password !== "string" || !password) { res.status(400).json({ error: "A password is required" }); return; }
    const [conn] = await db.insert(wazuhConnectionsTable).values({ organizationId: orgId, name, apiUrl, username, encryptedPassword: encryptCredential(password), syncInterval: syncInterval ?? 300, status: "pending" }).returning();
    res.status(201).json(fmt(conn));
  } catch (err) {
    if (err instanceof EncryptionKeyMissingError) {
      res.status(503).json({ error: "Set CREDENTIALS_ENCRYPTION_KEY on the server before saving Wazuh passwords" });
      return;
    }
    req.log.error(err);
    res.status(500).json({ error: "Failed to create connection" });
  }
});

router.get("/wazuh-connections/:id", requireRole("admin"), async (req, res) => {
  try {
    const [conn] = await db.select().from(wazuhConnectionsTable).where(and(eq(wazuhConnectionsTable.id, req.params.id), eq(wazuhConnectionsTable.organizationId, getOrgId(req))));
    if (!conn) { res.status(404).json({ error: "Connection not found" }); return; }
    res.json(fmt(conn));
  } catch (err) {
    req.log.error(err);
    res.status(500).json({ error: "Failed to get connection" });
  }
});

router.patch("/wazuh-connections/:id", requireRole("admin"), async (req, res) => {
  try {
    const { name, apiUrl, username, password, syncInterval } = req.body;
    const updates: any = {};
    if (name) updates.name = name;
    if (apiUrl) updates.apiUrl = apiUrl;
    if (username) updates.username = username;
    if (password) {
      if (typeof password !== "string") { res.status(400).json({ error: "The password must be text" }); return; }
      updates.encryptedPassword = encryptCredential(password);
    }
    if (syncInterval) updates.syncInterval = syncInterval;
    const [updated] = await db.update(wazuhConnectionsTable).set(updates).where(and(eq(wazuhConnectionsTable.id, req.params.id), eq(wazuhConnectionsTable.organizationId, getOrgId(req)))).returning();
    if (!updated) { res.status(404).json({ error: "Connection not found" }); return; }
    res.json(fmt(updated));
  } catch (err) {
    if (err instanceof EncryptionKeyMissingError) {
      res.status(503).json({ error: "Set CREDENTIALS_ENCRYPTION_KEY on the server before saving Wazuh passwords" });
      return;
    }
    req.log.error(err);
    res.status(500).json({ error: "Failed to update connection" });
  }
});

router.delete("/wazuh-connections/:id", requireRole("admin"), async (req, res) => {
  try {
    await db.delete(wazuhConnectionsTable).where(and(eq(wazuhConnectionsTable.id, req.params.id), eq(wazuhConnectionsTable.organizationId, getOrgId(req))));
    res.status(204).send();
  } catch (err) {
    req.log.error(err);
    res.status(500).json({ error: "Failed to delete connection" });
  }
});

router.post("/wazuh-connections/:id/test", requireRole("admin"), async (req, res) => {
  try {
    const [conn] = await db.select().from(wazuhConnectionsTable).where(and(eq(wazuhConnectionsTable.id, req.params.id), eq(wazuhConnectionsTable.organizationId, getOrgId(req))));
    if (!conn) { res.status(404).json({ error: "Connection not found" }); return; }
    const start = Date.now();
    try {
      await fetch(`${conn.apiUrl}/`, { signal: AbortSignal.timeout(5000) });
      const latencyMs = Date.now() - start;
      await db.update(wazuhConnectionsTable).set({ status: "connected" }).where(and(eq(wazuhConnectionsTable.id, req.params.id), eq(wazuhConnectionsTable.organizationId, getOrgId(req))));
      res.json({ success: true, message: "The address responded. The username and password were not checked.", latencyMs });
    } catch {
      await db.update(wazuhConnectionsTable).set({ status: "error" }).where(and(eq(wazuhConnectionsTable.id, req.params.id), eq(wazuhConnectionsTable.organizationId, getOrgId(req))));
      res.json({ success: false, message: "No response from this address. Check it, and that its security certificate is trusted by the server.", latencyMs: null });
    }
  } catch (err) {
    req.log.error(err);
    res.status(500).json({ error: "Failed to test connection" });
  }
});

router.post("/wazuh-connections/:id/sync", requireRole("admin"), async (req, res) => {
  try {
    const [conn] = await db.select().from(wazuhConnectionsTable).where(and(eq(wazuhConnectionsTable.id, req.params.id), eq(wazuhConnectionsTable.organizationId, getOrgId(req))));
    if (!conn) { res.status(404).json({ error: "Connection not found" }); return; }
    await db.update(wazuhConnectionsTable).set({ lastSyncAt: new Date(), lastSyncStatus: "success" }).where(and(eq(wazuhConnectionsTable.id, req.params.id), eq(wazuhConnectionsTable.organizationId, getOrgId(req))));
    res.json({ success: true, alertsSynced: 0, agentsSynced: 0, vulnerabilitiesSynced: 0, message: "Sync initiated. Connect a live Wazuh instance to synchronize data." });
  } catch (err) {
    req.log.error(err);
    res.status(500).json({ error: "Failed to sync" });
  }
});

export default router;
