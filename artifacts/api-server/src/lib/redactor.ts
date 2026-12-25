import { isIPv4, isIPv6 } from "node:net";

type Kind = "COMPUTER" | "ORGANIZATION" | "USER" | "EMAIL" | "HOST" | "INTERNAL_IP" | "EXTERNAL_IP" | "MAC_ADDRESS";

export interface KnownNames {
  computers: string[];
  users: string[];
  organizations: string[];
  /** Subdomains are hidden too. */
  domains: string[];
}

const PLACEHOLDER = /\b(COMPUTER|ORGANIZATION|USER|EMAIL|HOST|INTERNAL_IP|EXTERNAL_IP|MAC_ADDRESS)\\?_(\d+)\b/g;
const IS_PLACEHOLDER = new RegExp(`^(?:${PLACEHOLDER.source}|SECRET)$`);
const OCTET = "(?:25[0-5]|2[0-4]\\d|1?\\d?\\d)";

const SECRET_FIELD = /((?:password|passwd|passphrase|pwd|secret|token|api[_-]?key|access[_-]?key)["']?\s*[=:]\s*)("[^"]*"|'[^']*'|[^\s,;&]+)/gi;
const BEARER = /(\bbearer\s+)[\w.~+/=-]{8,}/gi;
const URL_LOGIN = /(:\/\/)[^\s/@]+@/g;
const EMAIL = /[\w.%+-]{1,64}@[a-z0-9-]{1,63}(?:\.[a-z0-9-]{1,63})*/gi;
const HOME_FOLDER = /((?:\/home\/|\/Users\/|\\Users\\))([^\s\\/"'<>|:]+)/gi;
const USER_FIELD = /(\b(?:(?:src|dst|target|subject)?user(?:[_ ]?name)?|account(?:[_ ]?name)?|login)["']?\s*[=:]\s*["']?)([^\s"',;)]+)/gi;
const QUOTED_USER = /(\b(?:user|account)\s+)(["'])([^"']+)\2/gi;
const SSH_USER = /(\bfor (?:invalid user |illegal user |user )?)(\S+)(?= from\b)/gi;
const WINDOWS_ACCOUNT = /(?<![\\\w])(?!HK)[A-Z][A-Z0-9-]{1,14}\\[\w.$-]+(?![\\\w.$-])/g;
const MAC = /(?<![\w:-])[0-9a-f]{2}(?:[:-][0-9a-f]{2}){5}(?![\w:-])/gi;
const MAYBE_IPV6 = /(?<![\w:.])[0-9a-f:.]{2,}/gi;
const IPV4 = new RegExp(`(?<![\\d.])(?:${OCTET}\\.){3}${OCTET}(?!\\d|\\.\\d)`, "g");
const INTERNAL_HOST = /(?<![\w.-])(?:[a-z0-9_-]{1,63}\.){1,10}(?:local|localdomain|lan|internal|corp|intranet|home)(?![\w-])/gi;

const escape = (text: string) => text.replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&");

/** Matches whole names only, longest first, so "web" does not match inside "web-01". */
function nameRegex(names: string[], prefix = ""): RegExp | null {
  const unique = [...new Set(names.map((name) => name.trim()).filter((name) => name.length >= 2))];
  if (unique.length === 0) return null;
  const options = unique.sort((a, b) => b.length - a.length).map(escape).join("|");
  return new RegExp(`(?<![\\p{L}\\p{N}_-])${prefix}(?:${options})(?![\\p{L}\\p{N}_-])`, "giu");
}

function isInternal(ip: string): boolean {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip)?.[1];
  if (mapped) return isInternal(mapped);
  if (isIPv6(ip)) return /^f[cd]|^fe[89ab]/i.test(ip);
  const [a, b] = ip.split(".").map(Number);
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254) || (a === 100 && b >= 64 && b <= 127);
}

/**
 * Replaces sensitive values with placeholders such as COMPUTER_1, and puts the
 * real values back into the answer. The same value always gets the same placeholder.
 * Free text can hold sensitive details in forms this does not recognize.
 */
export class Redactor {
  private readonly originals = new Map<string, string>();
  private readonly placeholders = new Map<string, string>();
  private readonly counts = new Map<Kind, number>();
  private readonly names: [Kind, RegExp | null][];

  constructor(known: KnownNames) {
    this.names = [
      ["HOST", nameRegex(known.domains, "(?:[a-z0-9_-]{1,63}\\.){0,10}")],
      ["COMPUTER", nameRegex(known.computers)],
      ["USER", nameRegex(known.users)],
      ["ORGANIZATION", nameRegex(known.organizations)],
    ];
  }

  redact(text: string): string {
    // Placeholders that are already in the text would otherwise get real values in the answer
    let result = text.replace(PLACEHOLDER, (match) => match.toLowerCase());
    result = result
      .replace(URL_LOGIN, "$1SECRET@")
      .replace(BEARER, "$1SECRET")
      .replace(SECRET_FIELD, "$1SECRET")
      .replace(EMAIL, (email) => email.startsWith("SECRET@") ? email : this.hide("EMAIL", email));
    for (const [kind, regex] of this.names) {
      if (regex) result = result.replace(regex, (name) => this.hide(kind, name));
    }
    return result
      .replace(HOME_FOLDER, (_, before: string, user: string) => before + this.hide("USER", user))
      .replace(USER_FIELD, (_, before: string, user: string) => before + this.hide("USER", user))
      .replace(QUOTED_USER, (_, before: string, quote: string, user: string) => before + quote + this.hide("USER", user) + quote)
      .replace(SSH_USER, (_, before: string, user: string) => before + this.hide("USER", user))
      .replace(WINDOWS_ACCOUNT, (account) => this.hide("USER", account))
      .replace(MAC, (mac) => this.hide("MAC_ADDRESS", mac))
      .replace(MAYBE_IPV6, (match) => {
        const ip = [match, match.replace(/[:.]$/, "")].find((candidate) => isIPv6(candidate));
        return ip ? this.hideIp(ip) + match.slice(ip.length) : match;
      })
      .replace(IPV4, (ip) => this.hideIp(ip))
      .replace(INTERNAL_HOST, (host) => this.hide("HOST", host));
  }

  /** Redacts every text inside, but not the names of the fields. */
  redactValue(value: unknown): unknown {
    return mapTexts(value, (text) => this.redact(text));
  }

  restore<T>(answer: T): T {
    return mapTexts(answer, (text) =>
      text.replace(PLACEHOLDER, (match, kind: string, number: string) => this.originals.get(`${kind}_${number}`) ?? match),
    ) as T;
  }

  private hideIp(ip: string): string {
    if (["127.0.0.1", "0.0.0.0", "::1", "::"].includes(ip)) return ip;
    if (!isIPv4(ip) && !isIPv6(ip)) return ip;
    return this.hide(isInternal(ip) ? "INTERNAL_IP" : "EXTERNAL_IP", ip);
  }

  private hide(kind: Kind, value: string): string {
    if (IS_PLACEHOLDER.test(value)) return value;
    const key = `${kind}:${value.toLowerCase()}`;
    let placeholder = this.placeholders.get(key);
    if (!placeholder) {
      const number = (this.counts.get(kind) ?? 0) + 1;
      this.counts.set(kind, number);
      placeholder = `${kind}_${number}`;
      this.placeholders.set(key, placeholder);
      this.originals.set(placeholder, value);
    }
    return placeholder;
  }
}

function mapTexts(value: unknown, change: (text: string) => string): unknown {
  if (typeof value === "string") return change(value);
  if (Array.isArray(value)) return value.map((item) => mapTexts(item, change));
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, mapTexts(item, change)]));
  }
  return value;
}
