import { X509Certificate } from "node:crypto";
import http from "node:http";
import https from "node:https";
import tls from "node:tls";

const TIMEOUT_MS = 15_000;
const MAX_RESPONSE_BYTES = 20 * 1024 * 1024;

/** A failure whose message is safe and useful to show to an administrator. */
export class WazuhError extends Error {}

export interface WazuhServer {
  url: string;
  username: string;
  password: string;
  /** PEM certificate to trust in addition to the public authorities. */
  caCertificate: string | null;
}

export interface JsonResponse {
  status: number;
  /** undefined when the server did not answer with JSON. */
  body: any;
}

/** Returns the certificate in a normalized form, or throws a WazuhError. */
export function parseCertificate(pem: string): string {
  if (pem.includes("PRIVATE KEY")) {
    throw new WazuhError("That contains a private key. Paste only the certificate.");
  }
  try {
    return new X509Certificate(pem).toString();
  } catch {
    throw new WazuhError("That is not a valid certificate. It should start with -----BEGIN CERTIFICATE-----");
  }
}

function tlsOptions(caCertificate: string | null): https.RequestOptions & tls.SecureContextOptions {
  if (!caCertificate) return {};
  const trusted = new X509Certificate(caCertificate);
  return {
    ca: [...tls.rootCertificates, caCertificate],
    // Lets a certificate signed by a private authority be trusted on its own
    allowPartialTrustChain: true,
    // Wazuh's default certificate only names "localhost". When the server presents exactly the
    // certificate the administrator saved, its name does not matter. Anything else must match.
    checkServerIdentity: (host, presented) =>
      presented.fingerprint256 === trusted.fingerprint256 ? undefined : tls.checkServerIdentity(host, presented),
  };
}

function explainNetworkError(error: NodeJS.ErrnoException): WazuhError {
  switch (error.code) {
    case "ENOTFOUND":
    case "EAI_AGAIN":
      return new WazuhError("The server name in the address was not found.");
    case "ECONNREFUSED":
      return new WazuhError("The server refused the connection. Check the address and port.");
    case "DEPTH_ZERO_SELF_SIGNED_CERT":
    case "SELF_SIGNED_CERT_IN_CHAIN":
    case "UNABLE_TO_VERIFY_LEAF_SIGNATURE":
    case "UNABLE_TO_GET_ISSUER_CERT_LOCALLY":
      return new WazuhError("The server's certificate is not trusted. Edit the connection and add its certificate.");
    case "ERR_TLS_CERT_ALTNAME_INVALID":
      return new WazuhError("The server's certificate was issued for a different name than the one in the address.");
    case "CERT_HAS_EXPIRED":
      return new WazuhError("The server's certificate has expired.");
    default:
      return new WazuhError("Could not connect to the server. Check the address and that it is reachable from SentinelIQ.");
  }
}

export function basicAuthorization(server: WazuhServer): string {
  return `Basic ${Buffer.from(`${server.username}:${server.password}`).toString("base64")}`;
}

/** Sends one request. Network and certificate problems reject with a WazuhError. */
export function requestJson(
  server: WazuhServer,
  request: { method: "GET" | "POST"; path: string; authorization: string; body?: unknown },
): Promise<JsonResponse> {
  const url = new URL(server.url.replace(/\/+$/, "") + request.path);
  const payload = request.body === undefined ? undefined : JSON.stringify(request.body);
  const options = {
    method: request.method,
    headers: {
      authorization: request.authorization,
      accept: "application/json",
      ...(payload && { "content-type": "application/json", "content-length": Buffer.byteLength(payload) }),
    },
  };

  return new Promise((resolve, reject) => {
    const onResponse = (response: http.IncomingMessage) => {
      const chunks: Buffer[] = [];
      let size = 0;
      response.on("data", (chunk: Buffer) => {
        size += chunk.length;
        if (size > MAX_RESPONSE_BYTES) outgoing.destroy(new WazuhError("Wazuh sent an unexpectedly large response."));
        else chunks.push(chunk);
      });
      response.on("error", fail);
      response.on("end", () => {
        clearTimeout(timer);
        let body: unknown;
        try {
          body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        } catch {
          // Left undefined: callers report it according to the status
        }
        resolve({ status: response.statusCode ?? 0, body });
      });
    };
    const fail = (error: Error) => {
      clearTimeout(timer);
      reject(error instanceof WazuhError ? error : explainNetworkError(error));
    };
    const outgoing =
      url.protocol === "https:"
        ? https.request(url, { ...options, ...tlsOptions(server.caCertificate) }, onResponse)
        : http.request(url, options, onResponse);
    // Covers the whole exchange, so a server that answers very slowly cannot block a sync
    const timer = setTimeout(() => outgoing.destroy(new WazuhError("The server took too long to answer.")), TIMEOUT_MS);
    outgoing.on("error", fail);
    outgoing.end(payload);
  });
}
