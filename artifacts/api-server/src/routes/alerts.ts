import { Router } from "express";
import { db } from "@workspace/db";
import { getCurrentUser, getOrgId } from "../middlewares/currentUser";
import { alertsTable, alertAnalysesTable, incidentsTable, type AlertAnalysis } from "@workspace/db";
import { eq, and, desc, sql } from "drizzle-orm";
import { describeChange, quote, recordChange } from "../lib/auditLog";
import { getAI, readFields } from "../lib/ai";
import { sendAnalysisError } from "../lib/analysisError";
import { moveAlerts } from "../lib/incidentAlerts";

const router = Router();
const ALERT_STATUSES = ["new", "acknowledged", "resolved"];

/** Text written without AI is stored with a confidence of 0. Earlier versions did not record the model, but only used one. */
function formatAnalysis(analysis: AlertAnalysis) {
  return {
    ...analysis,
    aiModelUsed: analysis.aiModelUsed ?? (analysis.confidenceScore > 0 ? "gpt-4o-mini" : null),
    generatedAt: analysis.generatedAt.toISOString(),
  };
}

router.get("/alerts", async (req, res) => {
  try {
    const orgId = getOrgId(req);
    const { severity, status, agentId, incidentId } = req.query as Record<string, string>;
    const limit = Math.min(Math.max(parseInt(req.query.limit as string) || 50, 1), 200);
    const offset = Math.max(parseInt(req.query.offset as string) || 0, 0);
    const conditions = [eq(alertsTable.organizationId, orgId)];
    if (severity) conditions.push(eq(alertsTable.severity, severity));
    if (status) conditions.push(eq(alertsTable.status, status));
    if (agentId) conditions.push(eq(alertsTable.agentId, agentId));
    if (incidentId) conditions.push(eq(alertsTable.incidentId, incidentId));
    const [items, [{ total }]] = await Promise.all([
      db.select().from(alertsTable).where(and(...conditions)).orderBy(desc(alertsTable.timestamp), desc(alertsTable.id)).limit(limit).offset(offset),
      db.select({ total: sql<number>`count(*)::int` }).from(alertsTable).where(and(...conditions)),
    ]);
    res.json({ items, total, offset, limit });
  } catch (err) {
    req.log.error(err);
    res.status(500).json({ error: "Failed to list alerts" });
  }
});

router.get("/alerts/stats", async (req, res) => {
  try {
    const orgId = getOrgId(req);
    const [row] = await db.select({
      total: sql<number>`count(*)::int`,
      critical: sql<number>`count(*) filter (where severity='critical')::int`,
      high: sql<number>`count(*) filter (where severity='high')::int`,
      medium: sql<number>`count(*) filter (where severity='medium')::int`,
      low: sql<number>`count(*) filter (where severity='low')::int`,
      newAlerts: sql<number>`count(*) filter (where status='new')::int`,
      acknowledged: sql<number>`count(*) filter (where status='acknowledged')::int`,
      resolved: sql<number>`count(*) filter (where status='resolved')::int`,
    }).from(alertsTable).where(eq(alertsTable.organizationId, orgId));
    res.json({ total: row?.total ?? 0, critical: row?.critical ?? 0, high: row?.high ?? 0, medium: row?.medium ?? 0, low: row?.low ?? 0, new: row?.newAlerts ?? 0, acknowledged: row?.acknowledged ?? 0, resolved: row?.resolved ?? 0 });
  } catch (err) {
    req.log.error(err);
    res.status(500).json({ error: "Failed to load alert stats" });
  }
});

router.get("/alerts/:id", async (req, res) => {
  try {
    const [alert] = await db.select().from(alertsTable).where(and(eq(alertsTable.id, req.params.id), eq(alertsTable.organizationId, getOrgId(req))));
    if (!alert) { res.status(404).json({ error: "Alert not found" }); return; }
    res.json(alert);
  } catch (err) {
    req.log.error(err);
    res.status(500).json({ error: "Failed to get alert" });
  }
});

router.patch("/alerts/:id", async (req, res) => {
  try {
    const orgId = getOrgId(req);
    const { status, falsePositive } = req.body;
    // An empty incident takes the alert out of its incident
    const incidentId: unknown = req.body.incidentId === "" ? null : req.body.incidentId;
    if (status !== undefined && !ALERT_STATUSES.includes(status)) {
      res.status(400).json({ error: `Status must be one of: ${ALERT_STATUSES.join(", ")}` });
      return;
    }
    if (falsePositive !== undefined && typeof falsePositive !== "boolean") {
      res.status(400).json({ error: "falsePositive must be true or false" });
      return;
    }
    let incidentTitle = "";
    if (incidentId) {
      const [incident] = typeof incidentId !== "string" ? [] : await db.select({ title: incidentsTable.title }).from(incidentsTable)
        .where(and(eq(incidentsTable.id, incidentId), eq(incidentsTable.organizationId, orgId)));
      if (!incident) { res.status(400).json({ error: "Incident not found" }); return; }
      incidentTitle = incident.title;
    }
    const isThisAlert = and(eq(alertsTable.id, req.params.id), eq(alertsTable.organizationId, orgId));
    const updated = await db.transaction(async (tx) => {
      const [before] = await tx.select().from(alertsTable).where(isThisAlert).for("update");
      if (!before) return undefined;
      if (incidentId !== undefined) await moveAlerts(tx, orgId, [req.params.id], incidentId as string | null);
      if (status !== undefined || falsePositive !== undefined) await tx.update(alertsTable).set({ status, falsePositive }).where(isThisAlert);
      const [alert] = await tx.select().from(alertsTable).where(isThisAlert);
      const changes = [
        ...describeChange("the status", before.status, alert.status),
        ...describeChange("false positive", before.falsePositive ? "yes" : "no", alert.falsePositive ? "yes" : "no"),
        ...(alert.incidentId === before.incidentId ? [] : [alert.incidentId ? `now part of incident ${quote(incidentTitle)}` : "taken out of its incident"]),
      ];
      if (changes.length) await recordChange(tx, getCurrentUser(req), { category: "alerts", message: `changed the alert ${quote(alert.ruleName)} on ${alert.agentName}: ${changes.join(", ")}`, targetId: alert.id });
      return alert;
    });
    if (!updated) { res.status(404).json({ error: "Alert not found" }); return; }
    res.json(updated);
  } catch (err) {
    req.log.error(err);
    res.status(500).json({ error: "Failed to update alert" });
  }
});

router.get("/alerts/:id/analysis", async (req, res) => {
  try {
    const [analysis] = await db.select().from(alertAnalysesTable).where(and(eq(alertAnalysesTable.alertId, req.params.id), eq(alertAnalysesTable.organizationId, getOrgId(req))));
    if (!analysis) { res.status(404).json({ error: "No analysis found. POST to generate one." }); return; }
    res.json(formatAnalysis(analysis));
  } catch (err) {
    req.log.error(err);
    res.status(500).json({ error: "Failed to get analysis" });
  }
});

router.post("/alerts/:id/analysis", async (req, res) => {
  try {
    const [alert] = await db.select().from(alertsTable).where(and(eq(alertsTable.id, req.params.id), eq(alertsTable.organizationId, getOrgId(req))));
    if (!alert) { res.status(404).json({ error: "Alert not found" }); return; }

    let analysis: any;
    const ai = await getAI(alert.organizationId);

    if (ai) {
      const prompt = ai.prompt`You are a cybersecurity analyst. Analyze this Wazuh security alert and provide a structured analysis.

Alert Details:
- Rule: ${alert.ruleName} (Level ${alert.ruleLevel})
- Severity: ${alert.severity}
- Description: ${alert.description}
- Agent: ${alert.agentName} (${alert.agentIp ?? "unknown IP"})
- Source IP: ${alert.sourceIp ?? "N/A"}
- MITRE Tactic: ${alert.mitreTactic ?? "N/A"}
- MITRE Technique: ${alert.mitreTechniqueId ?? "N/A"} - ${alert.mitreTechnique ?? "N/A"}
- Timestamp: ${alert.timestamp.toISOString()}

Respond with a JSON object containing: summary, threatDescription, businessImpact, investigationSteps (array), remediationPlan (array), recommendedActions (array), containmentActions (array), affectedAssets (array), analystNotes, executiveSummary, confidenceScore (0-1), severity.`;

      const answer = await ai.askForJson([{ role: "user", content: prompt }]);
      const confidence = Number(answer?.confidenceScore);
      analysis = {
        ...readFields(answer, {
          texts: ["summary", "threatDescription", "businessImpact", "analystNotes", "executiveSummary", "severity"],
          lists: ["investigationSteps", "remediationPlan", "recommendedActions", "containmentActions", "affectedAssets"],
        }),
        confidenceScore: confidence >= 0 && confidence <= 1 ? confidence : 0,
      };
    } else {
      analysis = {
        summary: `${alert.ruleName} detected on ${alert.agentName}`,
        threatDescription: `A ${alert.severity} severity security event: ${alert.description}`,
        businessImpact: "Potential unauthorized access or system compromise if not addressed promptly.",
        investigationSteps: [`Review logs on ${alert.agentName}`, "Check for related events from the same source IP", "Verify system integrity"],
        remediationPlan: ["Isolate affected system if compromise confirmed", "Reset credentials for affected accounts", "Apply relevant security patches"],
        recommendedActions: ["Escalate to Tier 2 analyst", "Enable enhanced monitoring on affected host"],
        containmentActions: ["Block source IP at firewall", "Disable compromised account"],
        affectedAssets: [alert.agentName],
        analystNotes: `Rule level ${alert.ruleLevel}. MITRE: ${alert.mitreTechniqueId ?? "N/A"}`,
        executiveSummary: `A ${alert.severity} security alert on ${alert.agentName} requires investigation.`,
        confidenceScore: 0,
        severity: alert.severity,
      };
    }

    await db.delete(alertAnalysesTable).where(eq(alertAnalysesTable.alertId, req.params.id));
    const [saved] = await db.insert(alertAnalysesTable).values({
      alertId: req.params.id,
      organizationId: alert.organizationId,
      summary: analysis.summary ?? "",
      threatDescription: analysis.threatDescription ?? "",
      businessImpact: analysis.businessImpact ?? "",
      investigationSteps: analysis.investigationSteps ?? [],
      remediationPlan: analysis.remediationPlan ?? [],
      recommendedActions: analysis.recommendedActions ?? [],
      containmentActions: analysis.containmentActions ?? [],
      affectedAssets: analysis.affectedAssets ?? [],
      analystNotes: analysis.analystNotes ?? "",
      executiveSummary: analysis.executiveSummary ?? "",
      confidenceScore: analysis.confidenceScore,
      severity: analysis.severity ?? alert.severity,
      aiModelUsed: ai?.getModel("analysis") ?? null,
      generatedAt: new Date(),
    }).returning();
    res.json(formatAnalysis(saved));
  } catch (err) {
    sendAnalysisError(req, res, err);
  }
});

export default router;
