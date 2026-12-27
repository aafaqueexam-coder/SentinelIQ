import { Router } from "express";
import { db } from "@workspace/db";
import { getOrgId, getCurrentUser, requireRole } from "../middlewares/currentUser";
import { RULE_TUNING_DECISIONS, ruleTuningDecisionsTable, ruleTuningRecommendationsTable, type RuleTuningDecision } from "@workspace/db";
import { and, eq, desc } from "drizzle-orm";
import { runRuleTuningJob, type RuleTuningRecommendation } from "../jobs/ruleTuningJob";
import { displayName, quote, recordChange } from "../lib/auditLog";

const router = Router();
const MAX_TEXT_LENGTH = 2_000;

const formatDecision = ({ organizationId: _, decidedAt, ...decision }: RuleTuningDecision) => ({ ...decision, decidedAt: decidedAt.toISOString() });

router.get("/rule-tuning", async (req, res) => {
  try {
    const orgId = getOrgId(req);
    const limit = parseInt(req.query.limit as string) || 10;

    const rows = await db
      .select()
      .from(ruleTuningRecommendationsTable)
      .where(eq(ruleTuningRecommendationsTable.organizationId, orgId))
      .orderBy(desc(ruleTuningRecommendationsTable.jobRunAt))
      .limit(limit);

    const results = rows.map((r) => ({
      ...r,
      recommendations: JSON.parse(r.recommendations),
      rawMetrics: JSON.parse(r.rawMetrics),
    }));

    res.json({ items: results, total: results.length });
  } catch (err) {
    req.log.error(err);
    res.status(500).json({ error: "Failed to list rule tuning jobs" });
  }
});

router.get("/rule-tuning/latest", async (req, res) => {
  try {
    const orgId = getOrgId(req);

    const [row] = await db
      .select()
      .from(ruleTuningRecommendationsTable)
      .where(eq(ruleTuningRecommendationsTable.organizationId, orgId))
      .orderBy(desc(ruleTuningRecommendationsTable.jobRunAt))
      .limit(1);

    if (!row) {
      res.status(404).json({ error: "No rule tuning results found. Trigger a run first." });
      return;
    }

    res.json({
      ...row,
      recommendations: JSON.parse(row.recommendations),
      rawMetrics: JSON.parse(row.rawMetrics),
    });
  } catch (err) {
    req.log.error(err);
    res.status(500).json({ error: "Failed to get latest rule tuning result" });
  }
});

router.post("/rule-tuning/run", requireRole("manager"), async (req, res) => {
  try {
    const orgId = getOrgId(req);
    req.log.info({ orgId }, "Manual rule tuning job triggered");

    await db.transaction((tx) => recordChange(tx, getCurrentUser(req), { category: "rule-tuning", message: "started rule tuning" }));
    const result = await runRuleTuningJob(orgId, "manual");

    res.json({
      ...result,
      recommendations: JSON.parse(result.recommendations),
      rawMetrics: JSON.parse(result.rawMetrics),
    });
  } catch (err) {
    req.log.error(err);
    res.status(500).json({ error: "Failed to run rule tuning job" });
  }
});

router.get("/rule-tuning/decisions", async (req, res) => {
  try {
    const decisions = await db.select().from(ruleTuningDecisionsTable)
      .where(eq(ruleTuningDecisionsTable.organizationId, getOrgId(req))).orderBy(desc(ruleTuningDecisionsTable.decidedAt));
    res.json(decisions.map(formatDecision));
  } catch (err) {
    req.log.error(err);
    res.status(500).json({ error: "Failed to list decisions" });
  }
});

/** Records a decision about a recommendation of the latest run. SentinelIQ never changes Wazuh itself. */
router.post("/rule-tuning/decisions", requireRole("manager"), async (req, res) => {
  try {
    const { ruleId, ruleName, action, decision, approvedChange, note } = req.body ?? {};
    if (!RULE_TUNING_DECISIONS.includes(decision)) { res.status(400).json({ error: `Decision must be one of: ${RULE_TUNING_DECISIONS.join(", ")}` }); return; }
    for (const text of [approvedChange, note]) {
      if (text !== undefined && text !== null && (typeof text !== "string" || text.length > MAX_TEXT_LENGTH)) {
        res.status(400).json({ error: `Texts can have up to ${MAX_TEXT_LENGTH.toLocaleString("en")} characters` });
        return;
      }
    }
    const organizationId = getOrgId(req);
    const user = getCurrentUser(req);
    const [latest] = await db.select().from(ruleTuningRecommendationsTable)
      .where(eq(ruleTuningRecommendationsTable.organizationId, organizationId))
      .orderBy(desc(ruleTuningRecommendationsTable.jobRunAt)).limit(1);
    const recommendations: RuleTuningRecommendation[] = latest ? JSON.parse(latest.recommendations) : [];
    const found = recommendations.find((r) => r.ruleId === ruleId && r.ruleName === ruleName && r.action === action);
    if (!found) { res.status(409).json({ error: "This recommendation has changed. Reload the page and look at it again." }); return; }

    const isApproved = decision === "approved";
    const suggestedChange = String(found.suggestedChange ?? "");
    const values = {
      organizationId, ruleId, ruleName, action, decision, suggestedChange,
      approvedChange: isApproved ? approvedChange?.trim() || suggestedChange : null,
      note: note?.trim() || null,
      decidedByName: displayName(user.record),
      decidedAt: new Date(),
    };
    const saved = await db.transaction(async (tx) => {
      const [row] = await tx.insert(ruleTuningDecisionsTable).values(values)
        .onConflictDoUpdate({
          target: [ruleTuningDecisionsTable.organizationId, ruleTuningDecisionsTable.ruleId, ruleTuningDecisionsTable.ruleName],
          set: values,
        }).returning();
      const changed = isApproved && row.approvedChange !== suggestedChange ? " with changes" : "";
      await recordChange(tx, user, { category: "rule-tuning", message: `${decision} the recommendation for rule ${ruleId} ${quote(ruleName)}${changed}`, targetId: row.id });
      return row;
    });
    res.json(formatDecision(saved));
  } catch (err) {
    req.log.error(err);
    res.status(500).json({ error: "Failed to save the decision" });
  }
});

router.delete("/rule-tuning/decisions/:id", requireRole("manager"), async (req, res) => {
  try {
    await db.transaction(async (tx) => {
      const [removed] = await tx.delete(ruleTuningDecisionsTable)
        .where(and(eq(ruleTuningDecisionsTable.id, req.params.id), eq(ruleTuningDecisionsTable.organizationId, getOrgId(req)))).returning();
      if (removed) await recordChange(tx, getCurrentUser(req), { category: "rule-tuning", message: `took back the decision about rule ${removed.ruleId} ${quote(removed.ruleName)}`, targetId: removed.id });
    });
    res.status(204).send();
  } catch (err) {
    req.log.error(err);
    res.status(500).json({ error: "Failed to take back the decision" });
  }
});

export default router;
