import { addAdmins, call, check, countLoggedErrors, finish, sql, startApp } from "../support/app.mjs";

addAdmins();
sql("insert into users(id,email,role,organization_id) values('user_v','v@x','auditor','demo-org')");

let allowed = 0;
await startApp({ port: 3137, env: { PLATFORM_ADMIN_EMAILS: "p@x" } });

sql("insert into users(id,email,role,organization_id) values('user_p','p@x','admin','demo-org'),('user_n','n@x','analyst','demo-org')");
const O = "/organizations";
let r = await call("GET", O, null, "user_p");
check(
  "default listed",
  r.json.map((o) => [o.id, o.name, o.userCount]),
  [["demo-org", "Default organization", 4]],
);
check("me", [(await call("GET", "/users/me", null, "user_p")).json.isPlatformAdmin, (await call("GET", "/users/me")).json.isPlatformAdmin], [true, false]);
for (const [n, b] of [
  ["none", {}],
  ["blank", { name: "  " }],
  ["number", { name: 5 }],
  ["long", { name: "x".repeat(101) }],
  ["plan", { name: "a", plan: 5 }],
])
  check("refused " + n, (await call("POST", O, b, "user_p")).status, 400);
check("only platform admins", [(await call("POST", O, { name: "x" })).status, (await call("DELETE", O + "/demo-org")).status], [403, 403]);
r = await call("POST", O, { name: " Acme " }, "user_p");
check("added", [r.status, r.json.name, r.json.userCount, r.json.plan], [201, "Acme", 0, "starter"]);
const A = r.json.id;
r = await call("POST", O, { name: "Acme" }, "user_p");
check("same name", r.status, 201);
const A2 = r.json.id;
check("other script", [(await call("POST", O, { name: "日本" }, "user_p")).status, (await call("POST", O, { name: "한국" }, "user_p")).status], [201, 201]);
check(
  "own only",
  (await call("GET", O)).json.map((o) => o.id),
  ["demo-org"],
);
r = await call("PATCH", O + "/demo-org", { name: " SOC " });
check("admin renames own", [r.status, r.json.name], [200, "SOC"]);
check("not another", (await call("PATCH", O + "/" + A, { name: "x" })).status, 404);
check("analyst no", (await call("PATCH", O + "/demo-org", { name: "x" }, "user_n")).status, 403);
check("blank rename", (await call("PATCH", O + "/demo-org", { name: "" })).status, 400);
await call("GET", O);
check("name stays", sql("select name from organizations where id='demo-org'"), "SOC");
r = await call("POST", "/users/invite?orgId=" + A, { email: "boss@acme.test", role: "admin" }, "user_p");
check("invited there", [r.status, r.json.organizationId], [201, A]);
check("switch ignored for others", (await call("GET", "/users/me?orgId=" + A)).json.organizationId, "demo-org");
check(
  "unknown org",
  [
    (await call("GET", "/users/me?orgId=nope", null, "user_p")).status,
    (await call("POST", "/incidents?orgId=nope", { title: "x" }, "user_p")).status,
    sql("select count(*) from incidents"),
  ],
  [404, 404, "0"],
);
r = await call("DELETE", O + "/" + A, null, "user_p");
check("not empty", [r.status, r.json.error], [400, "Only an empty organization can be deleted. This one still has 1 person."]);
check("still there", sql(`select count(*) from organizations where id='${A}'`), "1");
await call("POST", "/incidents?orgId=" + A2, { title: "x" }, "user_p");
r = await call("DELETE", O + "/" + A2, null, "user_p");
check("incident keeps it", [r.status, /1 incident\./.test(r.text)], [400, true]);
await call("DELETE", "/users/" + sql(`select id from users where organization_id='${A}'`) + "?orgId=" + A, null, "user_p");
check("empty goes", [(await call("DELETE", O + "/" + A, null, "user_p")).status, sql(`select count(*) from organizations where id='${A}'`)], [204, "0"]);
check("default stays", (await call("DELETE", O + "/demo-org", null, "user_p")).status, 400);
check("logged", sql("select count(*) from audit_log where message like 'deleted the organization%'"), "1");
// incidents
const i = (await call("POST", "/incidents", { title: "Old", description: "d" })).json.id,
  I = "/incidents/" + i;
r = await call("PATCH", I, { title: " New ", description: "  line1\nline2 " }, "user_n");
check("edited", [r.json.title, r.json.description], ["New", "line1\nline2"]);
check("history", /edited the title, edited the description/.test((await call("GET", I + "/timeline")).text), true);
let n = sql("select count(*) from incident_notes");
await call("PATCH", I, { title: "New", description: "line1\nline2" });
check("no change, no entry", sql("select count(*) from incident_notes"), n);
check(
  "refused",
  [
    (await call("PATCH", I, { title: " " })).status,
    (await call("PATCH", I, { description: 5 })).status,
    (await call("PATCH", I, { title: "x" }, "user_v")).status,
    (await call("PATCH", I, { title: "x" }, "user_b")).status,
  ],
  [400, 400, 403, 404],
);
r = await call("PATCH", I, { description: "" });
check("description cleared", [r.status, r.json.description], [200, ""]);
const i2 = (await call("POST", "/incidents", { title: "T" })).json.id;
n = sql("select count(*) from incident_notes");
await call("PATCH", "/incidents/" + i2, { title: "T", description: "" });
check("empty stays empty", sql("select count(*) from incident_notes"), n);
// vulnerabilities
sql("insert into vulnerabilities(id,organization_id,connection_id,cve_id,title,agent_id,agent_name) values('v','demo-org','c','CVE-1','t','1','web')");
const V = "/vulnerabilities/v";
r = await call("PATCH", V, { remediationNote: " Patch on Friday " }, "user_n");
check("note", [r.status, r.json.remediationNote, r.json.status], [200, "Patch on Friday", "open"]);
check(
  "note refused",
  [
    (await call("PATCH", V, { remediationNote: 5 })).status,
    (await call("PATCH", V, { remediationNote: "x".repeat(10001) })).status,
    (await call("PATCH", V, { remediationNote: "x" }, "user_v")).status,
    (await call("PATCH", V, { remediationNote: "x" }, "user_b")).status,
  ],
  [400, 400, 403, 404],
);
r = await call("PATCH", V, { status: "fixed" });
check("status keeps note", r.json.remediationNote, "Patch on Friday");
r = await call("PATCH", V, { remediationNote: "" });
check("note removed", [r.status, r.json.remediationNote], [200, null]);
r = await call("PATCH", V, { remediationNote: null });
check("null fine", r.status, 200);
check("note text not in log", sql("select count(*) from audit_log where message like '%Friday%'"), "0");

check("errors", countLoggedErrors(), allowed);

finish();
