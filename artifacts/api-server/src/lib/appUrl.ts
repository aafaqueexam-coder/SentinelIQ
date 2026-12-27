function loadAppUrl(): string | null {
  const value = process.env.APP_URL?.trim();
  if (!value) return null;
  if (!URL.canParse(value) || !/^https?:$/.test(new URL(value).protocol)) throw new Error("APP_URL must be the address of the SentinelIQ website, such as https://sentineliq.example.com");
  return value.replace(/\/+$/, "");
}

const appUrl = loadAppUrl();

/** The full address of a page, for messages. null when the server does not know its address. */
export const getPageUrl = (path: string): string | null => appUrl && appUrl + path;
