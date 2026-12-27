import { Router } from "express";
import { db } from "@workspace/db";
import { getCurrentUser, getOrgId, requireRole } from "../middlewares/currentUser";
import { vulnerabilitiesTable, wazuhAgentsTable, wazuhConnectionsTable, type WazuhConnection } from "@workspace/db";
import { eq, and } from "drizzle-orm";
import { describeChange, describeHiddenChange, quote, recordChange } from "../lib/auditLog";
import { encryptCredential, EncryptionKeyMissingError } from "../lib/credentials";
import { checkWazuhAccess } from "../lib/wazuhClient";
import { parseCertificate, WazuhError } from "../lib/wazuhHttp";
import { checkAlertAccess, checkVulnerabilityAccess } from "../lib/wazuhIndexer";
import { deleteOrphanedCompliance } from "../jobs/wazuhComplianceSync";
import { describeProblems, describeWazuhError, getApiServer, getIndexerServer, syncConnection, type SyncProblem } from "../jobs/wazuhSync";

const router = Router();
function fmt(c: any) { return { ...c, encryptedPassword: undefined, encryptedIndexerPassword: undefined, lastSyncAt: c.lastSyncAt?.toISOString() ?? null, createdAt: c.createdAt.toISOString() }; }

function parseApiUrl(value: unknown): string {
  const url = typeof value === "string" && URL.canParse(value.trim()) ? new URL(value.trim()) : null;
  if (!url || !["http:", "https:"].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new WazuhError("Enter an address such as https://wazuh.example.com:55000");
  }
  return url.href.replace(/\/+$/, "");
}

/** undefined leaves the certificate unchanged, an empty value removes it. */
function parseOptionalCertificate(value: unknown): string | null | undefined {
  if (value === undefined) return undefined;
  return typeof value === "string" && value.trim() ? parseCertificate(value.trim()) : null;
}

/** The columns to change for the indexer. An empty address turns off collecting alerts and vulnerabilities. */
function parseIndexerSettings(body: any, current: WazuhConnection | null): Partial<WazuhConnection> {
  const changes: Partial<WazuhConnection> = {};
  if (body.alertMinLevel !== undefined) {
    if (!Number.isInteger(body.alertMinLevel) || body.alertMinLevel < 0 || body.alertMinLevel > 15) {
      throw new WazuhError("The lowest alert level must be a number from 0 to 15");
    }
    changes.alertMinLevel = body.alertMinLevel;
  }
  if (body.indexerUrl === "" || body.indexerUrl === null) {
    return { ...changes, indexerUrl: null, indexerUsername: null, encryptedIndexerPassword: null, indexerCaCertificate: null, alertsReadUntil: null, vulnerabilitiesReadAt: null };
  }
  const indexerUrl = body.indexerUrl === undefined ? current?.indexerUrl : parseApiUrl(body.indexerUrl);
  if (!indexerUrl) return changes;

  const { indexerPassword } = body;
  if (indexerPassword && typeof indexerPassword !== "string") throw new WazuhError("The password must be text");
  const username = body.indexerUsername || current?.indexerUsername;
  if (typeof username !== "string") throw new WazuhError("Enter the indexer username");
  const isNewAddress = indexerUrl !== current?.indexerUrl;
  // Otherwise the saved password could be sent to any server just by changing the address
  if (isNewAddress && !indexerPassword) {
    throw new WazuhError(current?.indexerUrl ? "Enter the indexer password again when changing its address" : "Enter the indexer password");
  }
  const caCertificate = parseOptionalCertificate(body.indexerCaCertificate);
  return {
    ...changes,
    indexerUrl,
    indexerUsername: username,
    ...(indexerPassword && { encryptedIndexerPassword: encryptCredential(indexerPassword) }),
    ...(caCertificate !== undefined && { indexerCaCertificate: caCertificate }),
    ...(isNewAddress && { alertsReadUntil: null, vulnerabilitiesReadAt: null }),
  };
}

function describeConnectionChanges(before: WazuhConnection, after: WazuhConnection): string[] {
  return [
    ...describeChange("the name", before.name, after.name),
    ...describeChange("the address", before.apiUrl, after.apiUrl),
    ...describeChange("the username", before.username, after.username),
    ...describeHiddenChange("the password", before.encryptedPassword, after.encryptedPassword),
    ...describeHiddenChange("the certificate", before.caCertificate, after.caCertificate),
    ...describeChange("the indexer address", before.indexerUrl, after.indexerUrl),
    ...describeChange("the indexer username", before.indexerUsername, after.indexerUsername),
    ...describeHiddenChange("the indexer password", before.encryptedIndexerPassword, after.encryptedIndexerPassword),
    ...describeHiddenChange("the indexer certificate", before.indexerCaCertificate, after.indexerCaCertificate),
    ...describeChange("the lowest alert level", before.alertMinLevel, after.alertMinLevel),
    ...describeChange("the seconds between syncs", before.syncInterval, after.syncInterval),
  ];
}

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
    const values = {
      organizationId: orgId, name, apiUrl: parseApiUrl(apiUrl), username, encryptedPassword: encryptCredential(password),
      caCertificate: parseOptionalCertificate(req.body.caCertificate) ?? null, syncInterval: syncInterval ?? 300, status: "pending",
      ...parseIndexerSettings(req.body, null),
    };
    const conn = await db.transaction(async (tx) => {
      const [created] = await tx.insert(wazuhConnectionsTable).values(values).returning();
      await recordChange(tx, getCurrentUser(req), { category: "connections", message: `added the Wazuh connection ${quote(created.name)} to ${created.apiUrl}`, targetId: created.id });
      return created;
    });
    res.status(201).json(fmt(conn));
  } catch (err) {
    if (err instanceof WazuhError) { res.status(400).json({ error: err.message }); return; }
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
    const [current] = await db.select().from(wazuhConnectionsTable).where(and(eq(wazuhConnectionsTable.id, req.params.id), eq(wazuhConnectionsTable.organizationId, getOrgId(req))));
    if (!current) { res.status(404).json({ error: "Connection not found" }); return; }
    const updates: any = parseIndexerSettings(req.body, current);
    if (name) updates.name = name;
    if (apiUrl) {
      updates.apiUrl = parseApiUrl(apiUrl);
      // Otherwise the saved password could be sent to any server just by changing the address
      if (!password && current.apiUrl.replace(/\/+$/, "") !== updates.apiUrl) {
        res.status(400).json({ error: "Enter the password again when changing the address" });
        return;
      }
    }
    const caCertificate = parseOptionalCertificate(req.body.caCertificate);
    if (caCertificate !== undefined) updates.caCertificate = caCertificate;
    if (username) updates.username = username;
    if (password) {
      if (typeof password !== "string") { res.status(400).json({ error: "The password must be text" }); return; }
      updates.encryptedPassword = encryptCredential(password);
    }
    if (syncInterval) updates.syncInterval = syncInterval;
    const updated = await db.transaction(async (tx) => {
      const [connection] = await tx.update(wazuhConnectionsTable).set(updates).where(and(eq(wazuhConnectionsTable.id, current.id), eq(wazuhConnectionsTable.organizationId, getOrgId(req)))).returning();
      if (!connection) return undefined;
      const changes = describeConnectionChanges(current, connection);
      // Another server has other results for the same computer numbers
      if (connection.apiUrl !== current.apiUrl) await tx.update(wazuhAgentsTable).set({ complianceReadAt: null }).where(eq(wazuhAgentsTable.connectionId, connection.id));
      if (changes.length) await recordChange(tx, getCurrentUser(req), { category: "connections", message: `changed the Wazuh connection ${quote(current.name)}: ${changes.join(", ")}`, targetId: current.id });
      // Without an indexer they would never be updated again, and stay open forever
      if (!connection.indexerUrl) await tx.delete(vulnerabilitiesTable).where(eq(vulnerabilitiesTable.connectionId, connection.id));
      return connection;
    });
    if (!updated) { res.status(404).json({ error: "Connection not found" }); return; }
    res.json(fmt(updated));
  } catch (err) {
    if (err instanceof WazuhError) { res.status(400).json({ error: err.message }); return; }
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
    const orgId = getOrgId(req);
    await db.transaction(async (tx) => {
      const [removed] = await tx.delete(wazuhConnectionsTable).where(and(eq(wazuhConnectionsTable.id, req.params.id), eq(wazuhConnectionsTable.organizationId, orgId))).returning();
      if (removed) await recordChange(tx, getCurrentUser(req), { category: "connections", message: `removed the Wazuh connection ${quote(removed.name)} to ${removed.apiUrl}`, targetId: removed.id });
      await tx.delete(wazuhAgentsTable).where(and(eq(wazuhAgentsTable.connectionId, req.params.id), eq(wazuhAgentsTable.organizationId, orgId)));
      await tx.delete(vulnerabilitiesTable).where(and(eq(vulnerabilitiesTable.connectionId, req.params.id), eq(vulnerabilitiesTable.organizationId, orgId)));
      await deleteOrphanedCompliance(tx, orgId);
    });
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
    const problems: SyncProblem[] = [];
    const check = async (part: SyncProblem["part"], run: () => Promise<void>) => {
      try {
        await run();
      } catch (err) {
        problems.push({ part, reason: describeWazuhError(err) });
        if (!(err instanceof WazuhError)) req.log.error(err);
      }
    };
    await check("Agents", () => checkWazuhAccess(getApiServer(conn)));
    const checkIndexer = (part: SyncProblem["part"], checkAccess: typeof checkAlertAccess) => check(part, async () => {
      const indexer = getIndexerServer(conn);
      if (indexer) await checkAccess(indexer);
    });
    await checkIndexer("Alerts", checkAlertAccess);
    await checkIndexer("Vulnerabilities", checkVulnerabilityAccess);
    const error = describeProblems(problems) || null;
    await db.update(wazuhConnectionsTable).set({ status: error ? "error" : "connected", lastSyncError: error }).where(eq(wazuhConnectionsTable.id, conn.id));
    res.json({ success: !error, message: error ?? (conn.indexerUrl ? "Signed in and able to read agents, alerts and vulnerabilities." : "Signed in and able to read agents."), latencyMs: error ? null : Date.now() - start });
  } catch (err) {
    req.log.error(err);
    res.status(500).json({ error: "Failed to test connection" });
  }
});

router.post("/wazuh-connections/:id/sync", requireRole("admin"), async (req, res) => {
  try {
    const [conn] = await db.select().from(wazuhConnectionsTable).where(and(eq(wazuhConnectionsTable.id, req.params.id), eq(wazuhConnectionsTable.organizationId, getOrgId(req))));
    if (!conn) { res.status(404).json({ error: "Connection not found" }); return; }
    res.json(await syncConnection(conn, { isManual: true }));
  } catch (err) {
    req.log.error(err);
    res.status(500).json({ error: "Failed to sync" });
  }
});

export default router;
