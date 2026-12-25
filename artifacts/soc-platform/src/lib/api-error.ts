/** The API's own explanation when it sent one, otherwise a general message. */
export function apiErrorMessage(error: unknown): string {
  const data = (error as { data?: { error?: unknown } | null } | null)?.data;
  return typeof data?.error === "string" ? data.error : "Please try again.";
}
