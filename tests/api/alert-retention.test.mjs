import { spawn } from "node:child_process";
import { addAdmins, call, check, countLoggedErrors, databaseUrl, finish, sql, startApp, wait } from "../support/app.mjs";

addAdmins();
sql("insert into users(id,email,role,organization_id) values('user_v','v@x','auditor','demo-org')");

await startApp({ port: 3115 });

const G = (u) => call("GET", "/alert-retention", null, u),
  P = (d, u) => call("PUT", "/alert-retention", { alertDays: d }, u),
  V = (d, u) => call("GET", "/alert-retention/preview?days=" + d, null, u);
sql("insert into users(id,email,role,organization_id) values('user_m','m@x','manager','demo-org')");
let r = await G();
check("off by default", r.json, { alertDays: null, nextRunAt: null, lastRunAt: null, lastDeletedCount: null });
for (const x of [0, 29, 3651, 45.5, "90", true, [90], -90]) check("bad " + x, (await P(x)).status, 400);
check("missing", (await call("PUT", "/alert-retention", {})).status, 400);
for (const x of ["", "abc", "10", "1e9"]) check("bad preview " + x, (await V(x)).status, 400);
check("manager no", [(await G("user_m")).status, (await P(90, "user_m")).status, (await V(90, "user_m")).status], [403, 403, 403]);
sql(
  `insert into alerts(id,organization_id,connection_id,rule_id,rule_name,description,severity,status,false_positive,agent_id,agent_name,timestamp,incident_id) select o||':'||g,o,'c','1','r','d',case when g%10=0 then 'critical' else 'low' end,case when g%20=0 then 'resolved' else 'new' end,g%30=0,'a','a',now()-g*interval '1 hour',case when g%50=0 then 'i1' end from generate_series(1,5000) g,(values('demo-org'),('orgB')) v(o)`,
);
sql(
  "insert into alert_analyses(id,alert_id,organization_id,summary,threat_description,business_impact,executive_summary,confidence_score,severity) select 'an'||id,id,organization_id,'s','t','b','e',0,'low' from alerts where id in('demo-org:4999','demo-org:5','orgB:4999','demo-org:5000')",
);
const A = (w, o = "demo-org") => +sql(`select count(*) from alerts where organization_id='${o}' and ${w}`);
const old = "timestamp<now()-interval '90 days'";
r = await V(90);
check(
  "preview",
  [r.json.deleted, r.json.unresolvedSerious, r.json.keptForIncidents],
  [
    A(old + " and incident_id is null"),
    A(old + " and incident_id is null and severity='critical' and status='new' and not false_positive"),
    A(old + " and incident_id is not null"),
  ],
);
check("not trivial", r.json.deleted > 2500 && r.json.unresolvedSerious > 50 && r.json.keptForIncidents > 50, true);
const expect = r.json.deleted;
check("preview deletes nothing", A("true"), 5000);
r = await P(90);
const hoursLeft = (new Date(r.json.nextRunAt) - Date.now()) / 36e5;
check("in a day", [r.status, r.json.alertDays, hoursLeft > 23.9 && hoursLeft <= 24], [200, 90, true]);
check("B unaffected", (await G("user_b")).json.alertDays, null);
r = await P(null);
check("off again", [r.json.alertDays, r.json.nextRunAt], [null, null]);
await P(90);
// due now: the every-minute check picks it up
sql("insert into alert_retention(organization_id,alert_days,next_run_at) values('orgB',null,now()-interval '1 hour')");
const lock = spawn("psql", [databaseUrl, "-qc", `begin; update alerts set incident_id='i2' where id='demo-org:4998'; select pg_sleep(66); commit`]);
sql("update alert_retention set next_run_at=now() where organization_id='demo-org'");
const t0 = Date.now();
while (Date.now() - t0 < 64000 && !(await G()).json.lastRunAt) await wait(500);
r = await G();
check("ran", [r.json.lastDeletedCount, new Date(r.json.nextRunAt) > Date.now() + 23 * 36e5], [expect - 1, true]);
await new Promise((r) => lock.on("exit", r));
check(
  "deleted until",
  sql("select abs(extract(epoch from now()-interval '90 days'-alerts_deleted_until))<7200 from alert_retention where organization_id='demo-org'"),
  "t",
);
check("being linked: kept", sql("select incident_id from alerts where id='demo-org:4998'"), "i2");
check(
  "only linked old ones left",
  [A(old + " and incident_id is null"), A(old + " and incident_id is not null")],
  [0, Math.floor(5000 / 50) - Math.floor(2160 / 50) + 1],
);
check("recent kept", A("timestamp>=now()-interval '90 days'") >= 2158, true);
check("B kept", A("true", "orgB"), 5000);
check("analyses", sql("select string_agg(alert_id,',' order by alert_id) from alert_analyses"), "demo-org:5,demo-org:5000,orgB:4999");
check("errors", countLoggedErrors(), 0);

finish();
