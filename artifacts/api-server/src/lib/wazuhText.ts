/** PostgreSQL text cannot hold NUL characters, which do appear in Wazuh data. */
export function cleanText(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  return String(value).replaceAll("\0", "") || null;
}
