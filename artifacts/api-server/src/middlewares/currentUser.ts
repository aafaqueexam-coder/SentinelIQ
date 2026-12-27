import type { Request, RequestHandler } from "express";
import { clerkClient, getAuth } from "@clerk/express";
import { db, usersTable, type User } from "@workspace/db";
import { eq, sql } from "drizzle-orm";
import { recordChange } from "../lib/auditLog";
import { DEFAULT_ORG_ID, organizationExists } from "../lib/organizations";

/** Roles from least to most powerful. Each role can do everything the previous ones can. */
export const ROLES = ["auditor", "analyst", "manager", "admin"] as const;
export type Role = (typeof ROLES)[number];

export interface CurrentUser {
  id: string;
  role: Role;
  organizationId: string;
  /** Listed in PLATFORM_ADMIN_EMAILS: manages every organization. */
  isPlatformAdmin: boolean;
  record: User;
}

declare global {
  namespace Express {
    interface Request {
      currentUser?: CurrentUser;
    }
  }
}

export function isRole(value: unknown): value is Role {
  return ROLES.includes(value as Role);
}

function isPlatformAdminEmail(email: string): boolean {
  return (process.env.PLATFORM_ADMIN_EMAILS ?? "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean)
    .includes(email.toLowerCase());
}

async function recordFirstSignIn(tx: Parameters<typeof recordChange>[0], user: User): Promise<void> {
  if (!user.organizationId) return;
  await recordChange(tx, { organizationId: user.organizationId, record: user }, {
    category: "people", message: `signed in for the first time, as ${user.role}`, targetId: user.id,
  });
}

/**
 * First sign-in: match the Clerk account to its invite by verified email.
 * Returns undefined when the person was never invited.
 */
async function linkFirstSignIn(clerkId: string): Promise<User | undefined> {
  const clerkUser = await clerkClient.users.getUser(clerkId);
  const primary = clerkUser.primaryEmailAddress;
  if (primary?.verification?.status !== "verified") return undefined;
  const email = primary.emailAddress.toLowerCase();

  const [invite] = await db.select().from(usersTable).where(sql`lower(${usersTable.email}) = ${email}`);
  if (invite) {
    // A parallel request linked this account first
    if (invite.id === clerkId) return invite;
    // Clerk ids start with "user_": this row already belongs to another account
    if (invite.id.startsWith("user_")) return undefined;
    const linked = await db.transaction(async (tx) => {
      const [user] = await tx
        .update(usersTable)
        .set({ id: clerkId, name: invite.name ?? clerkUser.fullName })
        .where(eq(usersTable.id, invite.id))
        .returning();
      if (user) await recordFirstSignIn(tx, user);
      return user;
    });
    if (linked) return linked;
  } else if (isPlatformAdminEmail(email)) {
    await db.transaction(async (tx) => {
      const [user] = await tx
        .insert(usersTable)
        .values({ id: clerkId, email, name: clerkUser.fullName, role: "admin", organizationId: DEFAULT_ORG_ID })
        .onConflictDoNothing()
        .returning();
      if (user) await recordFirstSignIn(tx, user);
    });
  }
  // Also covers a parallel request having created or linked the row first
  const [user] = await db.select().from(usersTable).where(eq(usersTable.id, clerkId));
  return user;
}

/** Loads the signed-in user's role and organization. Must run after requireAuth. */
export const loadCurrentUser: RequestHandler = async (req, res, next) => {
  try {
    const clerkId = getAuth(req).userId!;
    const [existing] = await db.select().from(usersTable).where(eq(usersTable.id, clerkId));
    const user = existing ?? (await linkFirstSignIn(clerkId));

    const isPlatformAdmin = !!user && isPlatformAdminEmail(user.email);
    const role = isPlatformAdmin ? "admin" : user?.role;
    if (!user || !isRole(role) || !user.organizationId) {
      res.status(403).json({ error: "Your account has not been given access. Ask an administrator for an invite." });
      return;
    }

    // Only platform admins may choose an organization; for everyone else orgId is ignored
    const requestedOrg = isPlatformAdmin && typeof req.query.orgId === "string" ? req.query.orgId : "";
    // Anything saved there would be lost
    if (requestedOrg && requestedOrg !== user.organizationId && !(await organizationExists(requestedOrg))) {
      res.status(404).json({ error: "This organization does not exist" });
      return;
    }
    req.currentUser = {
      id: user.id,
      role,
      organizationId: requestedOrg || user.organizationId,
      isPlatformAdmin,
      record: user,
    };
    next();
  } catch (err) {
    req.log.error(err);
    res.status(500).json({ error: "Failed to load your account" });
  }
};

export function getCurrentUser(req: Request<any, any, any, any>): CurrentUser {
  if (!req.currentUser) throw new Error("loadCurrentUser must run before this route");
  return req.currentUser;
}

export function getOrgId(req: Request<any, any, any, any>): string {
  return getCurrentUser(req).organizationId;
}

function deny(res: Parameters<RequestHandler>[1]): void {
  res.status(403).json({ error: "You do not have permission to do this" });
}

/** Allows the given role and every more powerful one. */
export function requireRole(minimum: Role): RequestHandler<any> {
  return (req, res, next) => {
    if (ROLES.indexOf(getCurrentUser(req).role) < ROLES.indexOf(minimum)) return deny(res);
    next();
  };
}

/** For pages that do not follow the order of the roles. */
export function requireOneOfRoles(...allowed: Role[]): RequestHandler<any> {
  return (req, res, next) => {
    if (!allowed.includes(getCurrentUser(req).role)) return deny(res);
    next();
  };
}

export const requirePlatformAdmin: RequestHandler<any> = (req, res, next) => {
  if (!getCurrentUser(req).isPlatformAdmin) return deny(res);
  next();
};

/** Baseline for every route: auditors can read, changing anything needs at least analyst. */
export const auditorsReadOnly: RequestHandler = (req, res, next) => {
  if (req.method === "GET" || req.method === "HEAD") return next();
  return requireRole("analyst")(req, res, next);
};
