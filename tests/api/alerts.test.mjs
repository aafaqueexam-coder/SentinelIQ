import fs from "node:fs";
import { addAdmins, call, certificate, certificatePath, check, finish, readLog, sql, startApp } from "../support/app.mjs";
import startWazuh from "../support/wazuh.mjs";
import startIndexer from "../support/indexer.mjs";

addAdmins();
const W = startWazuh(5621),
  I = startIndexer(5622),
  I2 = startIndexer(5623, "other");
let allowed = 0;
await startApp({ port: 3105 });

const base = { name: "W", apiUrl: "https://127.0.0.1:5621", username: "wazuh", password: "Pä:ss1", caCertificate: certificate("good") },
  ix = { indexerUrl: "https://127.0.0.1:5622/", indexerUsername: "reader", indexerPassword: "Ix:pw1", indexerCaCertificate: certificate("good") };
const now = Date.now(),
  H = 36e5,
  n = () => +sql("select count(*) from alerts");
for (const [k, x] of [
  ["no pw", { indexerPassword: undefined }],
  ["no user", { indexerUsername: undefined }],
  ["url", { indexerUrl: "ftp://x" }],
  ["level", { alertMinLevel: 16 }],
  ["level str", { alertMinLevel: "7" }],
  ["key", { indexerCaCertificate: fs.readFileSync(certificatePath("good.key"), "utf8") }],
])
  check("bad " + k, (await call("POST", "/wazuh-connections", { ...base, ...ix, ...x })).status, 400);
let r = await call("POST", "/wazuh-connections", base);
const C = "/wazuh-connections/" + r.json.id,
  sync = async () => (await call("POST", C + "/sync")).json,
  test = async () => (await call("POST", C + "/test")).json,
  patch = (b) => call("PATCH", C, b);
r = await sync();
check("agents only", [r.success, r.alertsSynced, r.message], [true, 0, "3 agents updated."]);
check("indexer untouched", I.reqs, 0);
r = await patch(ix);
check("add indexer", r.status, 200);
check("no secrets returned", /ndexerPassword|Ix:pw1|v1:/.test(r.text), false);
check("encrypted", sql("select encrypted_indexer_password from wazuh_connections").startsWith("v1:"), true);
r = await test();
check("test", [r.success, r.message], [true, "Signed in and able to read agents, alerts and vulnerabilities."]);
check("test stores none", n(), 0);
r = await sync();
check(
  "quiet is remembered",
  [r.success, sql("select alerts_read_until between now()-interval '16 minutes' and now()-interval '14 minutes' from wazuh_connections")],
  [true, "t"],
);
sql("update wazuh_connections set alerts_read_until=null");
I.add("old", now - 8 * 24 * H);
I.add("low", now - H, 3);
I.add("full", now - 2 * H, 12, {
  full_log: "a\0b" + "x".repeat(20000),
  data: { srcip: "1.2.3.4" },
  rule: { description: "De\0sc", mitre: { id: ["T1110", "T1021"], tactic: ["Credential Access", "Lateral Movement"], technique: ["Brute Force", "SSH"] } },
});
I.add("win", now - 2 * H, 15, { agent: { id: "000", name: "mgr" }, data: { win: { eventdata: { ipAddress: "-" } } } });
I.add("bare", now - 2 * H, 7, { agent: undefined });
I.alerts.push({ _id: "nots", _source: { id: "z", rule: { level: 9 } } });
r = await sync();
check(
  "first",
  [r.success, r.alertsSynced, r.message],
  [true, 3, "3 agents updated. 3 new alerts. The indexer has no vulnerability data. It needs Wazuh 4.8 or later."],
);
let a = (await call("GET", "/alerts")).json;
const by = (k) => a.items.find((x) => x.id.endsWith(":" + k)),
  f = by("full");
check(
  "full",
  [f.severity, f.description, f.rawLog.length, f.sourceIp, f.mitreTechniqueId, f.mitreTactic, f.agentName, f.status, f.ruleId],
  ["high", "Desc", 10000, "1.2.3.4", "T1110", "Credential Access", "web", "new", "5710"],
);
check("win", [by("win").severity, by("win").sourceIp, by("win").agentIp], ["critical", null, null]);
check("bare", by("bare").agentName, "Unknown");
check(
  "agent filter matches agent id",
  (await call("GET", "/alerts?agentId=" + encodeURIComponent((await call("GET", "/agents")).json.find((x) => x.name === "host-1").id))).json.total,
  1,
);
check("org B none", (await call("GET", "/alerts", null, "user_b")).json.total, 0);
await call("PATCH", "/alerts/" + encodeURIComponent(f.id), { status: "resolved" });
r = await sync();
check("repeat adds none", r.alertsSynced, 0);
check("status kept", sql("select status from alerts where id like '%:full'"), "resolved");
I.add("fresh", now - 60e3);
r = await sync();
check("fresh", r.alertsSynced, 1);
I.add("late", now - 10 * 60e3);
r = await sync();
check("late within overlap", r.alertsSynced, 1);
for (const [m, re] of [
  ["403", /Alerts: .*not allowed/],
  ["html", /like a Wazuh indexer/],
  ["shards", /could not search everything/],
  ["timedout", /could not search everything/],
]) {
  I.mode = m;
  const u = sql("select alerts_read_until from wazuh_connections");
  r = await sync();
  check("mode " + m, [r.success, re.test(r.message), /SECRET/.test(r.message), r.agentsSynced], [false, true, false, 3]);
  check("progress kept " + m, sql("select alerts_read_until from wazuh_connections"), u);
}
I.mode = "ok";
W.mode = "500";
I.add("agdown", Date.now());
r = await sync();
check("alerts work when agents fail", [r.success, r.alertsSynced, /Agents: /.test(r.message)], [false, 1, true]);
W.mode = "ok";
r = await sync();
check("recovered", (await call("GET", C)).json.lastSyncError, null);
// same address again: nothing re-read from scratch; new address needs password
check("move needs password", (await patch({ indexerUrl: "https://127.0.0.1:5623" })).status, 400);
check("no leak", I2.reqs, 0);
await patch({ indexerUrl: "https://127.0.0.1:5623", indexerPassword: "Ix:pw1" });
r = await sync();
check("wrong cert, no login", [r.success, I2.reqs], [false, 0]);
r = await patch({ indexerUrl: "" });
check(
  "off",
  [r.json.indexerUrl, r.json.indexerUsername, sql("select coalesce(encrypted_indexer_password,$$none$$) from wazuh_connections")],
  [null, null, "none"],
);
r = await sync();
check("off sync", r.message, "3 agents updated.");
// backlog: more than one sync's limit, many equal timestamps, failure in the middle
sql("delete from alerts");
I.alerts = [];
const t = now - 5 * 24 * H;
for (let i = 0; i < 21300; i++) I.add("b" + String(i).padStart(6, "0"), t + Math.floor(i / 700) * 1000);
await patch(ix);
I.mode = "page2";
r = await sync();
check("stops midway", [r.success, n()], [false, 500]);
I.mode = "ok";
r = await sync();
check("limit", [r.success, /More will follow/.test(r.message)], [true, true]);
r = await sync();
check("all arrive", [n(), /More/.test(r.message)], [21300, false]);
// remove and add again
await call("DELETE", C);
check("alerts kept", n(), 21300);
r = await call("POST", "/wazuh-connections", { ...base, ...ix });
const C2 = "/wazuh-connections/" + r.json.id;
check("create with indexer", r.status, 201);
await call("POST", C2 + "/sync");
r = (await call("POST", C2 + "/sync")).json;
check("no duplicates", [r.success, n()], [true, 21300]);
check("low when asked", (await call("PATCH", C2, { alertMinLevel: 0 })).json.alertMinLevel, 0);
I.add("lown", Date.now(), 2);
r = (await call("POST", C2 + "/sync")).json;
check("low collected", r.alertsSynced, 1);
r = (await call("GET", "/alerts?limit=99999")).json;
check("limit cap", r.items.length, 200);
const p1 = (await call("GET", "/alerts?limit=200")).json.items,
  p2 = (await call("GET", "/alerts?limit=200&offset=200")).json.items;
check("pages do not repeat", new Set([...p1, ...p2].map((x) => x.id)).size, 400);
check("bad paging", (await call("GET", "/alerts?limit=-1&offset=-5")).status, 200);
const log = readLog();
check("no secrets in log", /Ix:pw1|cmVhZGVy/.test(log), false);
check("unexpected errors", (log.match(/"level":50/g) || []).length, 0);

finish();
