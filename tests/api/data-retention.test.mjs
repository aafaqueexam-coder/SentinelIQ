import { spawn } from "node:child_process";
import { addAdmins, call, check, countLoggedErrors, databaseUrl, finish, sql, startApp, wait } from "../support/app.mjs";

const URL = "/data-retention";
const get = async (kind, user) => (await call("GET", URL, null, user)).json.find((settings) => settings.kind === kind);
const save = (kind, days, user) => call("PUT", `${URL}/${kind}`, { days }, user);
const preview = (kind, days, user) => call("GET", `${URL}/${kind}/preview/${days}`, null, user);
const count = (table, condition = "true") => Number(sql(`select count(*) from ${table} where ${condition}`));

addAdmins();
sql("insert into users(id,email,role,organization_id) values('user_m','m@x','manager','demo-org')");
await startApp({ port: 3139 });

const all = await call("GET", URL);
check(
  "everything is kept at first",
  all.json.map(({ kind, days, minDays }) => [kind, days, minDays]),
  [
    ["vulnerabilities", null, 90],
    ["incidents", null, 90],
    ["ai-answers", null, 30],
    ["activity-log", null, 365],
  ],
);
check(
  "only for admins",
  [(await call("GET", URL, null, "user_m")).status, (await save("incidents", 90, "user_m")).status, (await preview("incidents", 90, "user_m")).status],
  [403, 403, 403],
);
for (const [kind, days] of [
  ["incidents", 89],
  ["activity-log", 364],
  ["ai-answers", 29],
  ["incidents", 3651],
  ["incidents", "90"],
  ["incidents", 90.5],
  ["incidents", undefined],
]) {
  check(`${days} days for ${kind} refused`, (await save(kind, days)).status, 400);
}
check("short preview refused", (await preview("activity-log", 30)).status, 400);
check("unknown kind", [(await save("alerts", 90)).status, (await preview("users", 90)).status, (await save("constructor", 90)).status], [404, 404, 404]);

// The same data in both organizations. "old" is 400 days old, "new" is 10.
for (const org of ["demo-org", "orgB"]) {
  for (const [age, days] of [
    ["old", 400],
    ["new", 10],
  ]) {
    const id = `${org}-${age}`;
    const date = `now() - interval '${days} days'`;
    sql(`
      insert into vulnerabilities(id,organization_id,connection_id,cve_id,title,agent_id,agent_name,status,detected_at,patched_at)
        values('${id}-fixed','${org}','c','CVE-1','t','1','a','fixed',now() - interval '500 days',${date}), ('${id}-open','${org}','c','CVE-2','t','1','a','open',${date},null);
      insert into incidents(id,organization_id,title,status,created_at,resolved_at)
        values('${id}-resolved','${org}','t','resolved',now() - interval '500 days',${date}), ('${id}-active','${org}','t','investigating',${date},null);
      insert into incident_notes(id,incident_id,organization_id,content,author_id,author_name)
        values('${id}-n1','${id}-resolved','${org}','n','u','U'), ('${id}-n2','${id}-active','${org}','n','u','U');
      insert into alerts(id,organization_id,connection_id,rule_id,rule_name,description,agent_id,agent_name,incident_id)
        values('${id}-a1','${org}','c','1','r','d','1','a','${id}-resolved'), ('${id}-a2','${org}','c','1','r','d','1','a','${id}-active');
      insert into ai_entity_analyses(id,organization_id,entity_type,entity_id,generated_at)
        values('${id}-e1','${org}','vulnerability','${id}-fixed',now()), ('${id}-e2','${org}','incident','${id}-resolved',now()),
              ('${id}-e3','${org}','incident','${id}-active',${date}), ('${id}-e4','${org}','mitre','${id}-fixed',${date});
      insert into alert_analyses(id,alert_id,organization_id,summary,threat_description,business_impact,generated_at) values('${id}-x','${id}-a1','${org}','s','t','b',${date});
      insert into ai_conversations(id,organization_id,user_id,created_at,updated_at) values('${id}-c','${org}','u',now() - interval '500 days',${date});
      insert into ai_messages(id,conversation_id,organization_id,role,content,created_at) values('${id}-m','${id}-c','${org}','user','q',now() - interval '500 days');
      insert into audit_log(id,organization_id,user_name,category,message,created_at) values('${id}-l','${org}','U','people','x',${date});`);
  }
}

const expected = { vulnerabilities: 1, incidents: 1, "ai-answers": 4, "activity-log": 1 };
const days = { vulnerabilities: 90, incidents: 180, "ai-answers": 30, "activity-log": 365 };
for (const kind of Object.keys(expected)) check(`preview of ${kind}`, (await preview(kind, days[kind])).json, { deleted: expected[kind] });

const first = await save("incidents", 180);
const hours = (new Date(first.json.nextRunAt) - Date.now()) / 3_600_000;
check("starts in a day", [first.status, first.json.days, hours > 23.9 && hours <= 24], [200, 180, true]);
check("nothing deleted yet", count("incidents"), 8);
check("turned off again", [(await save("incidents", null)).json.nextRunAt, (await get("incidents", "user_b")).days], [null, null]);
for (const kind of Object.keys(expected)) await save(kind, days[kind]);
check("change is in the activity log", count("audit_log", "message = 'changed how long resolved incidents are kept from forever to 180 days'"), 2);

// Someone reopens an old incident at this moment, so it must stay
sql("insert into incidents(id,organization_id,title,status,resolved_at) values('busy','demo-org','t','resolved',now() - interval '300 days')");
const editor = spawn("psql", [databaseUrl, "-qc", "begin; update incidents set status='open', resolved_at=null where id='busy'; select pg_sleep(66); commit"]);
const editorDone = new Promise((resolve) => editor.on("exit", resolve));
await wait(300);
sql("update data_retention set next_run_at = now() where organization_id='demo-org'");
const isDone = async () => (await call("GET", URL)).json.every((settings) => settings.lastRunAt);
for (let seconds = 0; seconds < 65 && !(await isDone()); seconds++) await wait(1000);
for (const kind of Object.keys(expected)) {
  const { lastDeletedCount, nextRunAt } = await get(kind);
  check(`${kind} deleted`, [lastDeletedCount, new Date(nextRunAt) - Date.now() > 23 * 3_600_000], [expected[kind], true]);
}
await editorDone;

const list = (table, column = "id") =>
  sql(`select string_agg(${column}, ' ' order by ${column}) from ${table} where organization_id='demo-org'`).replaceAll("demo-org-", "");
check("vulnerabilities left", list("vulnerabilities"), "new-fixed new-open old-open");
check("incidents left", list("incidents"), "busy new-active new-resolved old-active");
check("notes left", list("incident_notes"), "new-n1 new-n2 old-n2");
check(
  "alerts stay, without the deleted incident",
  sql("select string_agg(id || ':' || coalesce(incident_id, '-'), ' ' order by id) from alerts where organization_id='demo-org'").replaceAll("demo-org-", ""),
  "new-a1:new-resolved new-a2:new-active old-a1:- old-a2:old-active",
);
check(
  "AI answers left",
  [list("ai_entity_analyses"), list("alert_analyses"), list("ai_conversations"), list("ai_messages")],
  ["new-e1 new-e2 new-e3 new-e4", "new-x", "new-c", "new-m"],
);
check("old log entry gone", [count("audit_log", "id='demo-org-old-l'"), count("audit_log", "id='demo-org-new-l'")], [0, 1]);
check(
  "deletions are in the activity log",
  sql("select string_agg(message, '; ' order by message) from audit_log where user_name='SentinelIQ'"),
  "deleted 1 activity log entry older than 365 days; deleted 1 fixed vulnerability older than 90 days; deleted 1 resolved incident older than 180 days; deleted 4 AI answers and conversations older than 30 days",
);
check(
  "the other organization keeps everything",
  ["vulnerabilities", "incidents", "ai_entity_analyses", "ai_messages", "audit_log"].map((table) => count(table, "organization_id='orgB'")),
  [4, 4, 8, 2, 2],
);

// Reports about that time must say that something is missing
const date = (daysAgo) => new Date(Date.now() - daysAgo * 86_400_000).toISOString().slice(0, 10);
const gaps = async (daysAgo) => {
  const report = await call("POST", "/reports", { type: "daily", period: date(daysAgo), timeZone: "UTC" });
  return (await call("GET", `/reports/${report.json.id}`)).json.content?.gaps.filter((gap) => /deleted automatically/.test(gap)).length;
};
check("report about deleted days says so", [await gaps(401), await gaps(5)], [2, 0]);
check("errors", countLoggedErrors(), 0);
finish();
