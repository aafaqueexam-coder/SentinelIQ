import fs from "node:fs";
import { addAdmins, call, certificate, certificatePath, check, finish, readLog, sql, startApp, wait } from "../support/app.mjs";
import startWazuh from "../support/wazuh.mjs";

addAdmins();
const W = startWazuh(5601),
  W2 = startWazuh(5602, { cert: "other" }),
  P = startWazuh(5603, { plain: true });
let allowed = 0;
await startApp({ port: 3104 });

const base = { name: "W", apiUrl: "https://127.0.0.1:5601/", username: "wazuh", password: "Pä:ss1" };
for (const u of ["nope", "ftp://x", "https://u:p@h:1", "https://h/?a=1"])
  check("bad url " + u, (await call("POST", "/wazuh-connections", { ...base, apiUrl: u })).status, 400);
check("bad cert", (await call("POST", "/wazuh-connections", { ...base, caCertificate: "junk" })).status, 400);
check(
  "key refused",
  /private key/.test(
    (await call("POST", "/wazuh-connections", { ...base, caCertificate: certificate("good") + fs.readFileSync(certificatePath("good.key"), "utf8") })).text,
  ),
  true,
);
const cr = await call("POST", "/wazuh-connections", base);
check("create", cr.status, 201);
const id = cr.json.id,
  C = "/wazuh-connections/" + id;
const test = async () => (await call("POST", C + "/test")).json,
  sync = async () => (await call("POST", C + "/sync")).json,
  patch = (b) => call("PATCH", C, b);
let r = await test();
check("untrusted cert", [r.success, /not trusted/.test(r.message)], [false, true]);
check("no login sent to untrusted", W.logins, 0);
await patch({ caCertificate: certificate("good") });
r = await test();
check("pinned cert, different name", [r.success, r.message], [true, "Signed in and able to read agents."]);
check("test stores no agents", sql("select count(*) from wazuh_agents"), "0");
await patch({ caCertificate: certificate("other") });
r = await test();
check("wrong cert refused", r.success, false);
await patch({ caCertificate: certificate("good") });
r = await sync();
check("sync", [r.success, r.agentsSynced, r.message], [true, 3, "3 agents updated."]);
let a = (await call("GET", "/agents")).json;
check("list w/o manager", a.map((x) => x.name).sort(), ["host-1", "host-3", "never"]);
const n = a.find((x) => x.name === "never"),
  h = a.find((x) => x.name === "host-1");
check("never", [n.status, n.lastKeepAlive, n.os, n.version], ["never_connected", null, "Unknown", "Unknown"]);
check(
  "fields",
  [h.os, h.version, h.groups, h.lastKeepAlive, h.status],
  ["Ubuntu 22.04 LTS", "4.14.0", ["default", "web"], "2026-12-25T10:00:00.000Z", "disconnected"],
);
check("single", (await call("GET", "/agents/" + encodeURIComponent(n.id))).status, 200);
check("org B sees none", [(await call("GET", "/agents", null, "user_b")).json.length, (await call("POST", C + "/sync", null, "user_b")).status], [0, 404]);
W.fill(1203);
r = await sync();
check("paging", [r.agentsSynced, sql("select count(*) from wazuh_agents")], [1203, "1203"]);
for (const [m, re] of [
  ["403", /not allowed/],
  ["500", /unexpected error \(500\)/],
  ["html", /like a Wazuh API/],
  ["partial", /could not complete/],
  ["page2fail", /500/],
  ["redirect", /302/],
  ["shift", /kept changing/],
]) {
  W.mode = m;
  r = await sync();
  check("mode " + m, [r.success, re.test(r.message), /SECRET/.test(r.message)], [false, true, false]);
  check("kept after " + m, sql("select count(*) from wazuh_agents"), "1203");
}
W.fill(1203);
W.mode = "ok";
let g = (await call("GET", C)).json;
check("error recorded", [g.status, g.lastSyncStatus, g.lastSyncError !== null, g.agentCount], ["error", "failed", true, 1203]);
W.agents[5].status = "active";
W.agents[5].name = "renamed";
W.agents.splice(10, 3);
W.calls.length = 0;
const two = await Promise.all([sync(), sync()]);
check("parallel shared", [two.map((x) => x.agentsSynced), W.calls.length], [[1200, 1200], 55]);
check("removed+updated", [sql("select count(*) from wazuh_agents"), sql("select name from wazuh_agents where id like '%:005'")], ["1200", "renamed"]);
g = (await call("GET", C)).json;
check("recovered", [g.status, g.lastSyncError], ["connected", null]);
await patch({ password: "wrong" });
r = await sync();
check("bad login", /username or password/.test(r.message), true);
check("address change needs password", (await patch({ apiUrl: "https://127.0.0.1:5602" })).status, 400);
check("same address ok", (await patch({ apiUrl: "https://127.0.0.1:5601/", name: "Z" })).status, 200);
check("no login leaked", W2.logins, 0);
check("with password ok", (await patch({ apiUrl: "https://127.0.0.1:5602", password: "Pä:ss1" })).status, 200);
r = await test();
check("other server refused by pin", [r.success, W2.logins], [false, 0]);
await patch({ apiUrl: "https://127.0.0.1:1", password: "Pä:ss1" });
r = await test();
check("refused", /refused/.test(r.message), true);
await patch({ apiUrl: "https://no-such.invalid", password: "Pä:ss1" });
r = await test();
check("dns", r.success, false);
const c2 = (await call("POST", "/wazuh-connections", { ...base, name: "P", apiUrl: "http://127.0.0.1:5603" })).json.id;
r = (await call("POST", `/wazuh-connections/${c2}/sync`)).json;
check("second server same numbers", [r.success, sql("select count(*) from wazuh_agents")], [true, "1203"]);
await call("DELETE", C, null, "user_b");
check("B cannot delete", sql("select count(*) from wazuh_agents"), "1203");
check("delete", (await call("DELETE", C)).status, 204);
check("its agents gone only", sql("select count(*) from wazuh_agents"), "3");
// timeout + schedule: c2 made due, must sync within ~a minute
P.fill(7);
sql(`update wazuh_connections set last_sync_at=now() where id='${c2}'`);
const t0 = Date.now();
P.mode = "hang";
const hang = call("POST", `/wazuh-connections/${c2}/test`);
r = (await hang).json;
check("timeout", [/too long/.test(r.message), Date.now() - t0 < 17000], [true, true]);
P.mode = "ok";
sql(`update wazuh_connections set last_sync_at=now()-interval '10 minutes' where id='${c2}'`);
while (Date.now() - t0 < 80000 && sql(`select count(*) from wazuh_agents where connection_id='${c2}'`) !== "7") await wait(1000);
check("scheduled sync", sql(`select count(*) from wazuh_agents where connection_id='${c2}'`), "7");
P.fill(1203);
P.mode = "shiftonce";
r = (await call("POST", `/wazuh-connections/${c2}/sync`)).json;
check("retry after one change", [r.success, r.agentsSynced], [true, 1202]);
const log = readLog();
check("no secrets in log", /Pä:ss1|Bearer tok|UMOkOnNzMQ/.test(log), false);
check("no unexpected errors", (log.match(/"level":50/g) || []).length, 0);

finish();
