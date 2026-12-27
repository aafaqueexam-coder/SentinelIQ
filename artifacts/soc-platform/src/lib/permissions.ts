export const canSeeActivityLog = (role?: string) => role === "admin" || role === "auditor";

export const canDeleteReports = (role?: string) => role === "admin" || role === "manager";

/** Managers only see the notifications there. */
export const canOpenSettings = (role?: string) => role === "admin" || role === "manager";

export const canTuneRules = (role?: string) => role === "admin" || role === "manager";

export const canScheduleReports = (role?: string) => role === "admin" || role === "manager";
