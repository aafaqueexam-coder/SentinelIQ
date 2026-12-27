import { addAdmins, call, check, countLoggedErrors, finish, sql, startApp, wait } from "../support/app.mjs";

addAdmins();
sql("insert into users(id,email,role,organization_id) values('user_v','v@x','auditor','demo-org')");

await startApp({ port: 3117 });

sql("insert into users(id,email,name,role,organization_id) values('user_m','m@x',null,'manager','demo-org'),('user_n','n@x','Nina','analyst','demo-org')");
sql("update users set name='Anna' where id='user_a'");
const Log = async (q = "", u) => await call("GET", "/audit-log?" + q, null, u);
const last = async () => {
  const r = (await Log("limit=1")).json;
  return r.items[0];
};
const says = async (n, m, cat) => {
  const e = await last();
  check(n, [e.userName, e.message, e.category], ["Anna", m, cat]);
};
const count = async () => (await Log()).json.total;
check("empty", (await Log()).json, { items: [], total: 0 });
check("who may read", [(await Log("", "user_v")).status, (await Log("", "user_m")).status, (await Log("", "user_n")).status], [200, 403, 403]);
for (const m of ["POST", "PUT", "PATCH", "DELETE"]) check("no " + m, (await call(m, "/audit-log", {})).status, 404);
check("bad category", (await Log("category=x")).status, 400);
let r = await call("POST", "/users/invite", { email: "New@x.test", role: "manager" });
await says("invite", "invited new@x.test as manager", "people");
const nid = r.json.id;
await call("POST", "/users/invite", { email: "new@x.test" });
check("refused invite not logged", await count(), 1);
await call("PATCH", "/users/" + nid, { role: "auditor" });
await says("role", "changed new@x.test: the role from manager to auditor", "people");
await call("PATCH", "/users/" + nid, { role: "auditor" });
await call("PATCH", "/users/user_a", { role: "analyst" });
await call("PATCH", "/users/user_b", { role: "auditor" });
await call("DELETE", "/users/user_b");
check("no change, no entry", await count(), 2);
await call("DELETE", "/users/user_n");
await says("remove", "removed Nina (n@x), who was analyst", "people");
r = await call("POST", "/wazuh-connections", {
  name: "Main",
  apiUrl: "https://w.test:55000",
  username: "u",
  password: "S3cretOne",
  indexerUrl: "https://i.test:9200",
  indexerUsername: "iu",
  indexerPassword: "S3cretTwo",
});
const c1 = r.json.id;
await says("connection", 'added the Wazuh connection "Main" to https://w.test:55000', "connections");
await call("PATCH", "/wazuh-connections/" + c1, { name: "Lab", apiUrl: "https://w2.test", password: "S3cretThree", alertMinLevel: 12 });
await says(
  "edit",
  'changed the Wazuh connection "Main": the name from Main to Lab, the address from https://w.test:55000 to https://w2.test, the password, the lowest alert level from 7 to 12',
  "connections",
);
await call("PATCH", "/wazuh-connections/" + c1, { indexerUrl: "" });
await says(
  "indexer off",
  'changed the Wazuh connection "Lab": the indexer address from https://i.test:9200 to none, the indexer username from iu to none, the indexer password',
  "connections",
);
await call("PATCH", "/wazuh-connections/" + c1, { name: "Lab" });
await call("DELETE", "/wazuh-connections/" + c1);
await says("gone", 'removed the Wazuh connection "Lab" to https://w2.test', "connections");
await call("DELETE", "/wazuh-connections/" + c1);
let n = await count();
check("count", n, 7);
await call("PUT", "/alert-retention", { alertDays: 90 });
await says("retention", "changed how long alerts are kept from forever to 90 days", "settings");
await call("PUT", "/alert-retention", { alertDays: 90 });
check("same retention", await count(), n + 1);
sql(
  "insert into alerts(id,organization_id,connection_id,rule_id,rule_name,description,severity,agent_id,agent_name,timestamp) values('demo-org:1','demo-org','c','1','Brute " +
    "x".repeat(300) +
    "','d','high','a','web',now()),('demo-org:2','demo-org','c','1','Login','d','high','a','web',now()),('demo-org:3','demo-org','c','1','old','d','high','a','web',now()-interval '100 days')",
);
const A = "/alerts/" + encodeURIComponent("demo-org:2");
r = await call("POST", "/incidents", { title: "Break-in", priority: "high", alertIds: ["demo-org:1"] });
const inc = r.json.id;
await says("incident", 'created the incident "Break-in" with 1 alert', "incidents");
await call("PATCH", A, { status: "resolved", falsePositive: true, incidentId: inc });
await says(
  "alert",
  'changed the alert "Login" on web: the status from new to resolved, false positive from no to yes, now part of incident "Break-in"',
  "alerts",
);
n = await count();
await call("PATCH", A, { status: "resolved" });
check("same status", await count(), n);
await call("PATCH", A, { incidentId: null });
await says("out", 'changed the alert "Login" on web: taken out of its incident', "alerts");
await call("PATCH", "/alerts/" + encodeURIComponent("demo-org:1"), { status: "acknowledged" });
check("long name cut", (await last()).message.length < 220, true);
await call("PATCH", "/incidents/" + inc, { status: "investigating", priority: "low" });
await says("incident change", 'changed the status from open to investigating, changed the priority from high to low (incident "Break-in")', "incidents");
await call("POST", `/incidents/${inc}/notes`, { content: "private text" });
await says("note", 'added a note to the incident "Break-in"', "incidents");
sql("insert into vulnerabilities(id,organization_id,connection_id,cve_id,title,agent_id,agent_name) values('v','demo-org','c','CVE-1','t','a','web')");
await call("PATCH", "/vulnerabilities/v", { status: "fixed", remediationNote: "did it" });
await says("vuln", "changed CVE-1 on web: the status from open to fixed, the remediation note", "vulnerabilities");
r = await call("POST", "/notification-channels", { name: "Ops", type: "slack", url: "https://hooks.slack.com/services/S3cretHook" });
await says("channel", 'added the slack channel "Ops"', "notifications");
await call("PATCH", "/notification-channels/" + r.json.id, { enabled: false, url: "https://hooks.slack.com/services/S3cretHook2" });
await says("channel change", 'changed the channel "Ops": enabled from yes to no, the link', "notifications");
await call("DELETE", "/notification-channels/" + r.json.id);
await says("channel gone", 'removed the slack channel "Ops"', "notifications");
r = await call("POST", "/reports", { type: "daily", period: "2026-01-01" });
await says("report", "created the daily report for 2026-01-01", "reports");
await call("DELETE", "/reports/" + r.json.id);
await says("report gone", "deleted the daily report for 2026-01-01", "reports");
await call("POST", "/rule-tuning/run", {}, "user_m");
let e = await last();
check("tuning", [e.userName, e.message], ["m@x", "started rule tuning"]);
sql("insert into organizations(id,name,slug) values('demo-org','Demo','demo') on conflict(id) do update set name='Demo'");
await call("PATCH", "/organizations/demo-org", { name: "Acme" });
await says("org", "changed the organization: the name from Demo to Acme", "settings");
check("no secrets", sql("select count(*) from audit_log where message ilike '%s3cret%' or message like '%private text%'"), "0");
r = (await Log("category=people")).json;
check("filter", [r.total, r.items.every((x) => x.category === "people")], [3, true]);
r = (await Log("limit=2&offset=1")).json;
const all = (await Log("limit=200")).json.items;
check(
  "paging, newest first",
  [r.items.map((x) => x.id), all.every((x, i) => !i || x.createdAt <= all[i - 1].createdAt)],
  [all.slice(1, 3).map((x) => x.id), true],
);
check("B sees nothing", (await Log("", "user_b")).json.total, 0);
check("org hidden", all[0].organizationId, undefined);
// without the log, nothing may change
n = await count();
sql("alter table audit_log rename to audit_log_x");
const s = [
  (await call("PATCH", "/users/user_m", { role: "admin" })).status,
  (await call("PATCH", A, { status: "new" })).status,
  (await call("DELETE", "/users/user_m")).status,
];
sql("alter table audit_log_x rename to audit_log");
check(
  "not recorded, not changed",
  [s, sql("select role from users where id='user_m'"), sql("select status from alerts where id='demo-org:2'"), await count()],
  [[500, 500, 500], "manager", "resolved", n],
);
for (let k = 0; k < 12; k++) await Promise.all([...Array(12)].map((_, x) => call("PATCH", A, { status: ["new", "acknowledged", "resolved"][(x + k) % 3] })));
const chain = (await Log("category=alerts&limit=200")).json.items
  .map((x) => x.message.match(/^changed the alert "Login" on web: the status from (\w+) to (\w+)$/))
  .filter(Boolean)
  .map((x) => x.slice(1));
const breaks = chain.filter(([f], i) => i < chain.length - 1 && f !== chain[i + 1][1]).length;
check("parallel changes in order", [chain.length > 50, breaks], [true, 0]);
console.log(chain.length + " simultaneous changes recorded");
sql("update alert_retention set next_run_at=now()");
for (let i = 0; i < 130 && +sql("select count(*) from alerts where id='demo-org:3'"); i++) await wait(500);
await wait(300);
e = await last();
check("automatic", [e.userName, e.userId, e.message], ["SentinelIQ", null, "deleted 1 alert older than 90 days"]);
check("errors", countLoggedErrors(), 3);

finish();
