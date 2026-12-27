import type { Request, Response } from "express";
import { describeAIError } from "./ai";

/** Tells people why the AI could not analyze something. */
export function sendAnalysisError(req: Request<any, any, any, any>, res: Response, err: unknown) {
  const problem = describeAIError(err);
  if (problem) {
    req.log.warn({ err }, "AI request failed");
    res.status(502).json({ error: problem });
    return;
  }
  req.log.error(err);
  res.status(500).json({ error: "Failed to generate analysis" });
}
