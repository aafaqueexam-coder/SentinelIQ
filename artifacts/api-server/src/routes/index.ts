import { Router, type IRouter } from "express";
import healthRouter from "./health";
import dashboardRouter from "./dashboard";
import alertsRouter from "./alerts";
import alertRetentionRouter from "./alertRetention";
import agentsRouter from "./agents";
import auditLogRouter from "./auditLog";
import complianceRouter from "./compliance";
import dataRetentionRouter from "./dataRetention";
import incidentsRouter from "./incidents";
import ipChecksRouter from "./ipChecks";
import vulnerabilitiesRouter from "./vulnerabilities";
import mitreRouter from "./mitre";
import securityScoreRouter from "./securityScore";
import wazuhRouter from "./wazuh";
import organizationsRouter from "./organizations";
import usersRouter from "./users";
import reportsRouter from "./reports";
import reportSchedulesRouter from "./reportSchedules";
import notificationsRouter from "./notifications";
import aiRouter from "./ai";
import ruleTuningRouter from "./ruleTuning";
import entityAIRouter from "./entityAI";
import { requireAuth } from "../middlewares/requireAuth";
import { auditorsReadOnly, loadCurrentUser } from "../middlewares/currentUser";

const router: IRouter = Router();

// Public: used by uptime checks
router.use(healthRouter);

// Everything below requires a signed-in, invited user
router.use(requireAuth, loadCurrentUser, auditorsReadOnly);

router.use(dashboardRouter);
router.use(alertsRouter);
router.use(alertRetentionRouter);
router.use(agentsRouter);
router.use(auditLogRouter);
router.use(complianceRouter);
router.use(dataRetentionRouter);
router.use(incidentsRouter);
router.use(ipChecksRouter);
router.use(vulnerabilitiesRouter);
router.use(mitreRouter);
router.use(securityScoreRouter);
router.use(wazuhRouter);
router.use(organizationsRouter);
router.use(usersRouter);
router.use(reportsRouter);
router.use(reportSchedulesRouter);
router.use(notificationsRouter);
router.use(aiRouter);
router.use(ruleTuningRouter);
router.use(entityAIRouter);

export default router;
