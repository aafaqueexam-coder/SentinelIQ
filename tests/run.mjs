/**
 * Runs all tests, or those whose name contains one of the given words: pnpm test incidents alerts
 * Each test gets its own new database on the server in TEST_DATABASE_URL.
 */
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
import path from "node:path";

const here = import.meta.dirname;
const root = path.dirname(here);
const serverUrl = process.env.TEST_DATABASE_URL ?? "postgresql://postgres:devpassword@localhost:5432";
const TIMEOUT_MS = 240_000;
/** Tests that run again with other settings. */
const VARIANTS = { "alert-details": ["", "ai"], "ai-chat": ["", "nokey"], email: ["", "off"] };
/** These take longest, because they wait for jobs that run once a minute. */
const FIRST = ["email", "data-retention", "alert-retention", "wazuh", "alerts", "vulnerabilities", "notifications"];

const psql = (database, query) => execFileSync("psql", [`${serverUrl}/${database}`, "-qAtc", query], { stdio: ["ignore", "pipe", "inherit"] });
/** On its own, because it cannot be part of a transaction. */
const dropDatabase = (name) => execFileSync("psql", [`${serverUrl}/postgres`, "-qAtc", `drop database if exists ${name} with (force)`], { stdio: "ignore" });
const temporary = mkdtempSync(path.join(tmpdir(), "sentineliq-tests-"));

function run(command, args, options) {
  return new Promise((resolve) => {
    const child = spawn(command, args, { ...options, stdio: ["ignore", "pipe", "pipe"], detached: true });
    let output = "";
    for (const stream of [child.stdout, child.stderr]) stream.on("data", (data) => { output += data; });
    const stop = () => { try { process.kill(-child.pid, "SIGKILL"); } catch { /* It already ended */ } };
    const timer = setTimeout(() => { output += "\nStopped, because it took too long"; stop(); }, TIMEOUT_MS);
    child.on("exit", (code) => { clearTimeout(timer); stop(); resolve({ ok: code === 0, output }); });
  });
}

function createCertificates() {
  const folder = path.join(temporary, "certificates");
  mkdirSync(folder);
  const names = {
    good: ["localhost"], other: ["localhost"],
    webhooks: ["hooks.slack.com", "*.10.environment.api.powerplatform.com", "*.westus.logic.azure.com"],
    "threat-intel": ["api.abuseipdb.com", "www.virustotal.com"],
  };
  for (const [name, hosts] of Object.entries(names)) {
    execFileSync("openssl", [
      "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "2", "-subj", "/CN=test",
      "-addext", `subjectAltName=${hosts.map((host) => `DNS:${host}`).join(",")}`,
      "-keyout", path.join(folder, `${name}.key`), "-out", path.join(folder, `${name}.crt`),
    ], { stdio: "ignore" });
  }
  return folder;
}

const certificates = createCertificates();
const words = process.argv.slice(2);
const tests = ["api", "browser"].flatMap((folder) => readdirSync(path.join(here, folder)).filter((file) => file.endsWith(".test.mjs")).map((file) => ({ folder, name: file.replace(".test.mjs", "") })))
  .filter(({ name }) => !words.length || words.some((word) => name.includes(word)))
  .sort((a, b) => (FIRST.indexOf(b.name) >= 0) - (FIRST.indexOf(a.name) >= 0));
if (!tests.length) { console.log("No test has this name"); process.exit(1); }

async function runTest({ folder, name }, variant) {
  const title = variant ? `${name} (${variant})` : name;
  const database = `sentineliq_test_${name}_${variant || "default"}`.replaceAll("-", "_");
  const log = path.join(temporary, `${database}.log`);
  const env = { ...process.env, DATABASE_URL: `${serverUrl}/${database}`, TEST_CERTIFICATES: certificates, TEST_LOG: log, TEST_VARIANT: variant };
  const start = Date.now();
  dropDatabase(database);
  psql("postgres", `create database ${database}`);
  try {
    const tables = await run("node", ["node_modules/drizzle-kit/bin.cjs", "push", "--config", "drizzle.config.ts"], { cwd: path.join(root, "lib/db"), env });
    const result = tables.ok ? await run("node", [path.join(here, folder, `${name}.test.mjs`)], { env }) : tables;
    console.log(`${result.ok ? "ok    " : "FAILED"} ${title}: ${result.output.trim()} (${Math.round((Date.now() - start) / 1000)} s)`);
    if (!result.ok) {
      try { console.log(`Last lines of the server log:\n${readFileSync(log, "utf8").split("\n").slice(-8).join("\n").slice(-3000)}`); } catch { /* It never started */ }
    }
    return result.ok;
  } finally {
    dropDatabase(database);
  }
}

const results = [];
/** One after the other, because they use the same ports. */
async function runVariants(test) {
  for (const variant of VARIANTS[test.name] ?? [""]) results.push(await runTest(test, variant));
}

const forApi = tests.filter(({ folder }) => folder === "api");
// Most of the time, a test only waits
await Promise.all(Array.from({ length: Number(process.env.TEST_PARALLEL) || availableParallelism() * 3 }, async () => {
  while (forApi.length) await runVariants(forApi.shift());
}));
// The browser needs the processor for itself
for (const test of tests.filter(({ folder }) => folder === "browser")) await runVariants(test);

rmSync(temporary, { recursive: true });
const failures = results.filter((ok) => !ok).length;
console.log(failures ? `\n${failures} of ${results.length} tests failed` : `\nAll ${results.length} tests passed`);
process.exit(failures ? 1 : 0);
