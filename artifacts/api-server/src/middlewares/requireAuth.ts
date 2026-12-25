import type { RequestHandler } from "express";
import { getAuth } from "@clerk/express";

/**
 * Rejects requests without a valid Clerk session with a 401.
 * Must be mounted after clerkMiddleware().
 */
export const requireAuth: RequestHandler = (req, res, next) => {
  if (!getAuth(req).userId) {
    res.status(401).json({ error: "Authentication required" });
    return;
  }
  next();
};
