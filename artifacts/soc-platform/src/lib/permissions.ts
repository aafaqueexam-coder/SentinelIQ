export const canSeeActivityLog = (role?: string) => role === "admin" || role === "auditor";
