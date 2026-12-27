import { addAdmins, call, certificate, check, finish, readLog, sql, startApp, wait } from "../support/app.mjs";
import startWazuh from "../support/wazuh.mjs";
import startIndexer from "../support/indexer.mjs";

addAdmins();
const W = startWazuh(5641),
  I = startIndexer(5642),
  I2 = startIndexer(5643, "other");
let allowed = 0;
await startApp({ port: 3109 });

const base = { name: "W", apiUrl: "https://127.0.0.1:5641", username: "wazuh", password: "Pä:ss1", caCertificate: certificate("good") },
  ix = { indexerUrl: "https://127.0.0.1:5642", indexerUsername: "reader", indexerPassword: "Ix:pw1", indexerCaCertificate: certificate("good") };
sql("insert into users(id,email,role,organization_id) values('user_v','v@x','auditor','demo-org')");
const V = (id, x = {}) => ({
  agent: { id: x.a || "001", name: x.n || "web" },
  package: { name: x.p || "lodash", version: "4.0", ...(x.arch && { architecture: x.arch }), ...(x.path && { path: x.path }) },
  vulnerability: {
    id,
    description: x.d === undefined ? "Bad " + id : x.d,
    severity: x.s || "High",
    score: { base: x.c ?? 7.5 },
    detected_at: x.t || "2026-12-01T00:00:00.000Z",
    scanner: { condition: x.cond || "Package less than 4.17.21" },
  },
});
let r = await call("POST", "/wazuh-connections", { ...base, ...ix });
const C = "/wazuh-connections/" + r.json.id,
  cid = r.json.id,
  sync = async () => (await call("POST", C + "/sync")).json,
  n = (w = "true") => +sql("select count(*) from vulnerabilities where " + w),
  list = async (q = "") => (await call("GET", "/vulnerabilities" + q)).json;
const ag = (await sync(), (await call("GET", "/agents")).json.map((a) => a.id.split(":")[1]).sort());
r = await sync();
check("no data", [r.success, r.vulnerabilitiesSynced, /no vulnerability data/.test(r.message)], [true, 0, true]);
check("not marked read", sql("select vulnerabilities_read_at is null from wazuh_connections"), "t");
I.vulns = [
  V("CVE-1", { s: "Critical", c: 9.8 }),
  V("CVE-2", { s: "-", c: -1, d: "" }),
  V("CVE-3", { d: "x\0y ".repeat(5000), cond: "Package less than or equal to 5" }),
  V("CVE-1", { a: "002", n: "db", s: "Critical", c: 9.8 }),
  V("CVE-4", { a: "000", n: "mgr", s: "Low", c: 2 }),
  V("CVE-5", { arch: "amd64" }),
  V("CVE-5", { arch: "arm64" }),
  V("CVE-6", { s: "None", c: 0, cond: "Package default status" }),
];
r = await sync();
check("first", [r.success, r.vulnerabilitiesSynced, r.message.includes("8 open vulnerabilities, 0 fixed since the last check.")], [true, 8, true]);
let l = (await list()).items,
  by = (c, a = "web") => l.find((x) => x.cveId === c && x.agentName === a);
check(
  "fields",
  [by("CVE-1").severity, by("CVE-1").cvssScore, by("CVE-1").fixedVersion, by("CVE-1").packageVersion, by("CVE-1").title],
  ["critical", 9.8, "4.17.21", "4.0", "Bad CVE-1"],
);
check("unrated", [by("CVE-2").severity, by("CVE-2").cvssScore, by("CVE-2").title], ["unknown", 0, "CVE-2 in lodash"]);
check("long", [by("CVE-3").description.length <= 10000, by("CVE-3").title.length <= 200, by("CVE-3").fixedVersion], [true, true, null]);
check("none", [by("CVE-6").severity, by("CVE-6").fixedVersion], ["unknown", null]);
check(
  "agent ids match",
  (await call("GET", "/agents")).json.some((a) => a.id === by("CVE-1").agentId),
  true,
);
check("dash", (await call("GET", "/dashboard")).json.vulnerableAssets, 3);
const id1 = by("CVE-1").id;
r = await sync();
check("repeat", [r.vulnerabilitiesSynced, n()], [8, 8]);
// rescan changes the date; one fixed; one of the server fixed; one new
I.vulns = I.vulns.filter((v) => !(v.vulnerability.id === "CVE-1" && v.agent.id === "001") && v.vulnerability.id !== "CVE-4");
I.vulns.forEach((v) => (v.vulnerability.detected_at = "2026-12-20T00:00:00.000Z"));
I.vulns.push(V("CVE-9"));
r = await sync();
check("fixed", [r.vulnerabilitiesSynced, /, 2 fixed/.test(r.message)], [7, true]);
l = (await list("?status=fixed")).items;
check("fixed rows", [l.map((x) => x.cveId).sort(), l.every((x) => x.patchedAt)], [["CVE-1", "CVE-4"], true]);
l = (await list()).items;
check("date kept", by("CVE-3").detectedAt, "2026-12-01T00:00:00.000Z");
let s = (await call("GET", "/vulnerabilities/stats")).json;
check("stats open only", [s.critical, s.open, s.fixed, s.total], [1, 7, 2, 9]);
I.vulns.push(V("CVE-1", { s: "Critical", c: 9.8, t: "2026-12-22T00:00:00.000Z" }));
await sync();
r = (await call("GET", "/vulnerabilities/" + encodeURIComponent(id1))).json;
check("back", [r.status, r.patchedAt, r.detectedAt], ["open", null, "2026-12-22T00:00:00.000Z"]);
// marking by hand
const P = (b, u) => call("PATCH", "/vulnerabilities/" + encodeURIComponent(id1), b, u);
check("bad status", (await P({ status: "x" })).status, 400);
check("auditor", (await P({ status: "fixed" }, "user_v")).status, 403);
check("org B", [(await P({ status: "fixed" }, "user_b")).status, (await call("GET", "/vulnerabilities", null, "user_b")).json.total], [404, 0]);
await P({ status: "fixed", remediationNote: "did it" });
await sync();
r = (await call("GET", "/vulnerabilities/" + encodeURIComponent(id1))).json;
check("still reported so open", [r.status, r.remediationNote], ["open", "did it"]);
// failures never mark anything fixed
const keep = [n("status='open'"), n()];
const all = I.vulns;
I.vulns = [...Array(1200)].map((_, i) => V("N-" + String(i).padStart(5, "0")));
for (const [m, re] of [
  ["403", /Vulnerabilities: .*not allowed to read wazuh-states/],
  ["shards", /could not search everything/],
]) {
  I.vmode = m;
  r = await sync();
  check("mode " + m, [r.success, re.test(r.message), /SECRET/.test(r.message), n("status='open'"), r.agentsSynced], [false, true, false, keep[0], 3]);
}
I.vmode = "page2";
r = await sync();
check("page2", [r.success, n("status='fixed'")], [false, keep[1] - keep[0]]);
I.vmode = "gone2";
r = await sync();
check("gone midway", [r.success, n("status='fixed'")], [false, keep[1] - keep[0]]);
I.vmode = "ok";
I.vulns = null;
r = await sync();
check("index gone keeps", [r.success, n("status='fixed'")], [true, keep[1] - keep[0]]);
// identical keys across a page border, 3 pages with missing fields
I.vulns = [...Array(1200)].map((_, i) => V("N-" + String(i).padStart(5, "0"), i % 2 ? { path: "/p" } : {}));
I.vulns.splice(500, 0, I.vulns[499], I.vulns[499]);
r = await sync();
check("paged", [r.success, r.vulnerabilitiesSynced], [true, 1200]);
// removed computer
I.vulns = all;
await sync();
sql(`update vulnerabilities set status='open' where agent_id='${cid}:002'`);
sql(
  `insert into vulnerabilities(id,organization_id,connection_id,cve_id,title,agent_id,agent_name,updated_at) values('gone','demo-org','${cid}','C','t','${cid}:077','old',now()-interval '1 day'),('other','demo-org','else','C','t','else:001','o',now()-interval '1 day')`,
);
await sync();
check("removed computer deleted", n("id='gone'"), 0);
check("other connection untouched", n("id='other' and status='open'"), 1);
// schedule: hourly
const q = I.vreqs,
  waitForSync = async () => {
    sql("update wazuh_connections set last_sync_at=null");
    for (let i = 0; i < 65; i++) {
      if (sql("select last_sync_at is not null from wazuh_connections") === "t") return;
      await wait(1000);
    }
  };
await waitForSync();
await wait(300);
check("scheduled skips within the hour", I.vreqs, q);
r = (await call("POST", C + "/test")).json;
check("test ok", r.message, "Signed in and able to read agents, alerts and vulnerabilities.");
I.vmode = "403";
r = (await call("POST", C + "/test")).json;
check("test 403", [r.success, /^Vulnerabilities: /.test(r.message)], [false, true]);
I.vmode = "ok";
// analysis without AI
r = await call("POST", "/vulnerabilities/" + encodeURIComponent(id1) + "/analysis");
check("analysis", [r.status, r.json.aiModelUsed, r.json.details.exploitability, /2 machine/.test(r.json.summary)], [200, null, undefined, true]);
check("caps", [(await list("?limit=9999")).limit, (await call("GET", "/vulnerabilities?limit=-1&offset=-1")).status], [200, 200]);
// off, then removal
await call("PATCH", C, { indexerUrl: "" });
check("off deletes", [n(`connection_id='${cid}'`), n()], [0, 1]);
await call("PATCH", C, ix);
await sync();
check("on again", n("status='open'") > 5, true);
await call("DELETE", C);
check("removed with connection", n(), 1);
const log = readLog();
check("no secrets", /Ix:pw1|SECRET/.test(log), false);
check("errors", (log.match(/"level":50/g) || []).length, 0);

finish();
