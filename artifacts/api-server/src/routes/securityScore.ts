import { Router } from "express";
import { calculateSecurityScore } from "../lib/securityScore";
import { getOrgId } from "../middlewares/currentUser";

const router = Router();

router.get("/security-score", async (req, res) => {
  try {
    res.json(await calculateSecurityScore(getOrgId(req)));
  } catch (err) {
    req.log.error(err);
    res.status(500).json({ error: "Failed to calculate security score" });
  }
});

export default router;
