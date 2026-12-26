export const canSeeActivityLog = (role?: string) => role === "admin" || role === "auditor";

export const canDeleteReports = (role?: string) => role === "admin" || role === "manager";
