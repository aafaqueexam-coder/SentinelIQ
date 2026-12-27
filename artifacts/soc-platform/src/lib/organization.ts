import { setOrganizationId } from "@workspace/api-client-react";

/** Per browser tab, so that two tabs can show different organizations. */
const STORAGE_KEY = "sentineliq-organization";

setOrganizationId(sessionStorage.getItem(STORAGE_KEY));

export const hasChosenOrganization = () => sessionStorage.getItem(STORAGE_KEY) !== null;

/** Loads the website again, so that nothing of the previous organization stays on the screen. null is the person's own. */
export function openOrganization(id: string | null, page = "/dashboard"): void {
  if (id) sessionStorage.setItem(STORAGE_KEY, id);
  else sessionStorage.removeItem(STORAGE_KEY);
  window.location.assign(import.meta.env.BASE_URL.replace(/\/$/, "") + page);
}
