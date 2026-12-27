import { alertsTable, db, IP_CHECK_SOURCES, ipChecksTable, type IpCheck, type IpCheckSource } from "@workspace/db";
import { and, eq } from "drizzle-orm";
import { Router, type Request } from "express";
import { isPublicIp } from "../lib/publicIp";
import { checkIp, IP_SOURCES, isSourceSetUp, ThreatIntelError } from "../lib/threatIntel";
import { getOrgId } from "../middlewares/currentUser";

const router = Router();
/** Newer answers are used again, because the services limit the number of requests. */
const MAX_AGE_MS = 24 * 60 * 60 * 1000;

/** Undefined when there is no such alert. */
async function findSourceIp(req: Request<{ id: string }>): Promise<string | null | undefined> {
  const [alert] = await db.select({ sourceIp: alertsTable.sourceIp }).from(alertsTable)
    .where(and(eq(alertsTable.id, req.params.id), eq(alertsTable.organizationId, getOrgId(req))));
  return alert && alert.sourceIp;
}

const loadChecks = (organizationId: string, ip: string) =>
  db.select().from(ipChecksTable).where(and(eq(ipChecksTable.organizationId, organizationId), eq(ipChecksTable.ip, ip)));

function format(ip: string | null, checks: IpCheck[], errors = new Map<IpCheckSource, string>()) {
  return {
    ip,
    canCheck: ip !== null && isPublicIp(ip),
    sources: IP_CHECK_SOURCES.map((source) => {
      const check = checks.find((c) => c.source === source);
      return {
        source, isSetUp: isSourceSetUp(source), result: check?.result ?? null,
        checkedAt: check?.checkedAt.toISOString() ?? null, error: errors.get(source) ?? null,
      };
    }),
  };
}

router.get("/alerts/:id/source-check", async (req, res) => {
  try {
    const ip = await findSourceIp(req);
    if (ip === undefined) { res.status(404).json({ error: "Alert not found" }); return; }
    res.json(format(ip, ip ? await loadChecks(getOrgId(req), ip) : []));
  } catch (err) {
    req.log.error(err);
    res.status(500).json({ error: "Failed to load what is known about the address" });
  }
});

/** Sends the source address of an alert to the services. Happens only when a person asks for it. */
router.post("/alerts/:id/source-check", async (req, res) => {
  try {
    const organizationId = getOrgId(req);
    const ip = await findSourceIp(req);
    if (ip === undefined) { res.status(404).json({ error: "Alert not found" }); return; }
    if (!ip || !isPublicIp(ip)) { res.status(400).json({ error: "Only addresses on the internet can be checked" }); return; }
    const sources = IP_CHECK_SOURCES.filter(isSourceSetUp);
    if (!sources.length) {
      res.status(400).json({ error: `No service is set up. Your administrator can set ${IP_CHECK_SOURCES.map((source) => IP_SOURCES[source].keyVariable).join(" or ")}.` });
      return;
    }
    const known = await loadChecks(organizationId, ip);
    const errors = new Map<IpCheckSource, string>();
    await Promise.all(sources.map(async (source) => {
      if (known.some((check) => check.source === source && check.checkedAt.getTime() > Date.now() - MAX_AGE_MS)) return;
      try {
        const values = { result: await checkIp(source, ip), checkedAt: new Date() };
        await db.insert(ipChecksTable).values({ organizationId, ip, source, ...values })
          .onConflictDoUpdate({ target: [ipChecksTable.organizationId, ipChecksTable.ip, ipChecksTable.source], set: values });
      } catch (err) {
        if (!(err instanceof ThreatIntelError)) throw err;
        req.log.warn({ err, source }, "Checking an address failed");
        errors.set(source, err.message);
      }
    }));
    res.json(format(ip, await loadChecks(organizationId, ip), errors));
  } catch (err) {
    req.log.error(err);
    res.status(500).json({ error: "Failed to check the address" });
  }
});

export default router;
