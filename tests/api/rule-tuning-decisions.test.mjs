import { addAdmins, call, check, countLoggedErrors, finish, sql, startApp } from "../support/app.mjs";

addAdmins();
sql("insert into users(id,email,role,organization_id) values('user_v','v@x','auditor','demo-org')");

let allowed = 0;
await startApp({ port: 3125 });

sql("insert into users(id,email,name,role,organization_id) values('user_m','m@x','Mia','manager','demo-org'),('user_n','n@x',null,'analyst','demo-org')");
sql(
  "insert into alerts(id,organization_id,connection_id,rule_id,rule_name,description,agent_id,agent_name,false_positive) select 'a'||g,'demo-org','c','10','Noisy rule','d','a','w',true from generate_series(1,40) g",
);
sql(
  "insert into alerts(id,organization_id,connection_id,rule_id,rule_name,description,agent_id,agent_name) select 'b'||g,'demo-org','c','20','Good rule','d','a','w' from generate_series(1,30) g",
);
const D = "/rule-tuning/decisions",
  P = (b, u = "user_m") => call("POST", D, b, u);
let r;
const base = { ruleId: "10", ruleName: "Noisy rule", action: "investigate_fp", decision: "approved" };
check("before a run", (await P(base)).status, 409);
r = await call("POST", "/rule-tuning/run", {}, "user_m");
check("run", [r.status, r.json.recommendations.map((x) => x.action).sort()], [200, ["investigate_fp", "keep"]]);
const sug = r.json.recommendations.find((x) => x.ruleId === "10").suggestedChange;
for (const [n, b] of [
  ["decision", { ...base, decision: "maybe" }],
  ["long", { ...base, note: "x".repeat(2001) }],
  ["type", { ...base, approvedChange: 5 }],
])
  check("bad " + n, (await P(b)).status, 400);
check("empty", (await P(undefined)).status, 400);
check("unknown rule", (await P({ ...base, ruleId: "99" })).status, 409);
check("other action", (await P({ ...base, action: "suppress" })).status, 409);
for (const u of ["user_n", "user_v"]) check(u, (await P(base, u)).status, 403);
check("org b", (await P(base, "user_b")).status, 409);
r = await P(base);
check(
  "approve",
  [r.status, r.json.decision, r.json.approvedChange === sug, r.json.note, r.json.decidedByName, "organizationId" in r.json],
  [200, "approved", true, null, "Mia", false],
);
r = await P({ ...base, approvedChange: "  Exclude 10.0.0.5  ", note: " ok " });
check(
  "change",
  [r.json.approvedChange, r.json.suggestedChange === sug, r.json.note, sql("select count(*) from rule_tuning_decisions")],
  ["Exclude 10.0.0.5", true, "ok", "1"],
);
r = await P({ ...base, decision: "rejected", approvedChange: "x", note: "needed" });
check("reject", [r.json.decision, r.json.approvedChange, r.json.note], ["rejected", null, "needed"]);
const id = r.json.id;
check("auditor reads", (await call("GET", D, null, "user_v")).json.length, 1);
check("b sees none", (await call("GET", D, null, "user_b")).json, []);
await call("DELETE", D + "/" + id, null, "user_b");
check("b cannot remove", (await call("GET", D)).json.length, 1);
check("analyst cannot remove", (await call("DELETE", D + "/" + id, null, "user_n")).status, 403);
await call("POST", "/rule-tuning/run", {}, "user_m");
check("kept after a new run", (await call("GET", D)).json.length, 1);
check("take back", [(await call("DELETE", D + "/" + id, null, "user_m")).status, (await call("GET", D)).json.length], [204, 0]);
check(
  "activity",
  sql("select string_agg(message,'|' order by created_at) from audit_log where message not like 'started%'"),
  'approved the recommendation for rule 10 "Noisy rule"|approved the recommendation for rule 10 "Noisy rule" with changes|rejected the recommendation for rule 10 "Noisy rule"|took back the decision about rule 10 "Noisy rule"',
);

check("errors", countLoggedErrors(), allowed);

finish();
