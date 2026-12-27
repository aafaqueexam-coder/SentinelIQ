/** Starts the built API for one test, with its own database, and offers the tools every test needs. */
import { execFileSync, spawn } from "node:child_process";
import { createSign, generateKeyPairSync } from "node:crypto";
import { closeSync, openSync, readFileSync } from "node:fs";
import path from "node:path";

export const root = path.resolve(import.meta.dirname, "../..");
export const databaseUrl = process.env.DATABASE_URL;
/** Some tests run more than once, with other settings. */
export const variant = process.env.TEST_VARIANT ?? "";
const certificates = process.env.TEST_CERTIFICATES;
const logFile = process.env.TEST_LOG;
if (!databaseUrl || !certificates || !logFile) throw new Error("Run the tests with `pnpm test`");

export const certificatePath = (file) => path.join(certificates, file);
export const certificate = (name) => readFileSync(certificatePath(`${name}.crt`), "utf8");
export const readLog = () => readFileSync(logFile, "utf8");
export const countLoggedErrors = () => (readLog().match(/"level":50/g) ?? []).length;
export const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Runs SQL. Returns the rows as text, with | between the columns. */
export const sql = (query) => execFileSync("psql", [databaseUrl, "-qAtc", query]).toString().trim();

let passed = 0;
let failed = 0;

/** Compares two values and goes on either way, so that one run shows every problem. */
export function check(name, actual, expected) {
  if (JSON.stringify(actual) === JSON.stringify(expected)) {
    passed++;
    return;
  }
  failed++;
  console.log(`FAILED ${name}\n  got      ${JSON.stringify(actual)}\n  expected ${JSON.stringify(expected)}`);
}

/** Every test ends with this. */
export function finish() {
  console.log(`${passed} passed, ${failed} failed`);
  process.exit(failed || !passed ? 1 : 0);
}

// Signs people in without Clerk: the server is told to trust this key
const keys = generateKeyPairSync("rsa", { modulusLength: 2048 });
const encode = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
export function createToken(userId) {
  const now = Math.floor(Date.now() / 1000);
  const content = `${encode({ alg: "RS256", typ: "JWT", kid: "test", cat: "cl_B7d4PD111AAA" })}.${encode({
    iss: "https://example.clerk.accounts.dev",
    sub: userId,
    sid: "session",
    iat: now - 5,
    nbf: now - 5,
    exp: now + 900,
    v: 2,
  })}`;
  return `${content}.${createSign("RSA-SHA256").update(content).sign(keys.privateKey, "base64url")}`;
}

let baseUrl;

/** Calls the API as a person. No userId means signed out. */
export async function call(method, url, body, userId = "user_a") {
  const response = await fetch(baseUrl + url, {
    method,
    headers: { "content-type": "application/json", ...(userId && { authorization: `Bearer ${createToken(userId)}` }) },
    body: method === "GET" || !body ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    /* Not every answer is JSON */
  }
  return { status: response.status, json, text };
}

export const serverEnv = {
  DATABASE_URL: databaseUrl,
  NODE_ENV: "production",
  CLERK_JWT_KEY: keys.publicKey.export({ type: "spki", format: "pem" }),
  CLERK_SECRET_KEY: "sk_test_x",
  CLERK_PUBLISHABLE_KEY: `pk_test_${Buffer.from("example.clerk.accounts.dev$").toString("base64")}`,
  CREDENTIALS_ENCRYPTION_KEY: "cd".repeat(32),
};
export const serverFile = path.join(root, "artifacts/api-server/dist/index.mjs");

/** Two organizations, each with an admin: user_a in demo-org and user_b in orgB. */
export function addAdmins() {
  sql(`insert into users(id,email,role,organization_id) values('user_a','a@x','admin','demo-org'),('user_b','b@x','admin','orgB')`);
}

export async function startApp({ port, env = {} }) {
  baseUrl = `http://localhost:${port}/api`;
  const log = openSync(logFile, "a");
  const server = spawn("node", [serverFile], { env: { ...process.env, ...serverEnv, ...env, PORT: String(port) }, stdio: ["ignore", log, log] });
  closeSync(log);
  const stop = () => server.kill();
  process.on("exit", stop);
  const ended = new Promise((resolve) => server.on("exit", resolve));
  for (let attempt = 0; ; attempt++) {
    if (server.exitCode !== null) throw new Error(`The server stopped:\n${readLog().slice(-2000)}`);
    const isUp = await fetch(`${baseUrl}/healthz`).then(
      (response) => response.ok,
      () => false,
    );
    if (isUp) break;
    if (attempt > 150) throw new Error("The server did not start");
    await wait(200);
  }
  return {
    stop: async () => {
      stop();
      await ended;
    },
  };
}
