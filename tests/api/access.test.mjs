import http from "node:http";
import { call as callAs, check, finish, sql, startApp } from "../support/app.mjs";

const call = (user, method, url, body) => callAs(method, url, body, user);
// Stand-in for Clerk, which knows the email address of each person
const people = {
  user_plat: ["Boss@x.test"],
  user_admA: ["adma@x.test"],
  user_mgrA: ["mgra@x.test"],
  user_anaA: ["anaa@x.test"],
  user_ana2A: ["ana2a@x.test"],
  user_audA: ["auda@x.test"],
  user_admB: ["admb@x.test"],
  user_stranger: ["stranger@x.test"],
  user_unver: ["victim@x.test", "unverified"],
  user_dupe: ["adma@x.test"],
  user_badrole: ["badrole@x.test"],
};
http
  .createServer((q, r) => {
    const id = q.url.split("/").pop().split("?")[0],
      p = people[id];
    r.setHeader("content-type", "application/json");
    if (!p) {
      r.statusCode = 404;
      return r.end('{"errors":[]}');
    }
    r.end(
      JSON.stringify({
        object: "user",
        id,
        first_name: "T",
        last_name: id,
        primary_email_address_id: "e1",
        email_addresses: [{ object: "email_address", id: "e1", email_address: p[0], verification: { status: p[1] || "verified" }, linked_to: [] }],
        phone_numbers: [],
        web3_wallets: [],
        external_accounts: [],
      }),
    );
  })
  .listen(3199);

await startApp({ port: 3100, env: { CLERK_API_URL: "http://localhost:3199", PLATFORM_ADMIN_EMAILS: " boss@x.test ,victim@x.test" } });

// first sign-in
check("stranger", (await call("user_stranger", "GET", "/alerts")).status, 403);
check("unverified platform email", (await call("user_unver", "GET", "/alerts")).status, 403);
const par = await Promise.all([1, 2, 3, 4].map(() => call("user_plat", "GET", "/users/me")));
check(
  "platform parallel first sign-in",
  par.map((x) => x.status),
  [200, 200, 200, 200],
);
check("plat role", par[0].json.role, "admin");
const org = await call("user_plat", "POST", "/organizations", { name: "Org B" });
check("create org", org.status, 201);
const B = org.json.id;
sql("insert into organizations(id,name,slug) values('demo-org','A','a')");
for (const [em, r] of [
  ["admA@x.test", "admin"],
  ["mgra@x.test", "manager"],
  ["anaa@x.test", "analyst"],
  ["ana2a@x.test", "analyst"],
  ["auda@x.test", "auditor"],
])
  check("invite " + em, (await call("user_plat", "POST", "/users/invite", { email: em, role: r })).status, 201);
check("invite B", (await call("user_plat", "POST", "/users/invite?orgId=" + B, { email: "admb@x.test", role: "admin" })).status, 201);
check("dup invite", (await call("user_plat", "POST", "/users/invite", { email: "ADMA@x.test" })).status, 409);
check("bad role", (await call("user_plat", "POST", "/users/invite", { email: "z@x.test", role: "root" })).status, 400);
sql("insert into users(id,email,role,organization_id) values('x1','badrole@x.test','superuser','demo-org')");
check("unknown stored role", (await call("user_badrole", "GET", "/alerts")).status, 403);
const me = await Promise.all([1, 2, 3].map(() => call("user_admA", "GET", "/users/me")));
check(
  "invite links (parallel)",
  me.map((x) => [x.status, x.json.id, x.json.role]),
  Array(3).fill([200, "user_admA", "admin"]),
);
check("second account same email", (await call("user_dupe", "GET", "/alerts")).status, 403);
for (const [u, r] of [
  ["user_mgrA", "manager"],
  ["user_anaA", "analyst"],
  ["user_ana2A", "analyst"],
  ["user_audA", "auditor"],
  ["user_admB", "admin"],
]) {
  const x = await call(u, "GET", "/users/me");
  check("me " + u, [x.json.role, x.json.organizationId], [r, u.endsWith("B") ? B : "demo-org"]);
}
// seed org A records
const SC = {};
const seed = (t, o) => {
  const cols = (SC[t] ??= sql(
    `select column_name||':'||data_type from information_schema.columns where table_name='${t}' and is_nullable='NO' and column_default is null`,
  )
    .split("\n")
    .filter(Boolean));
  const v = {};
  for (const x of cols) {
    const [k, ty] = x.split(":");
    v[k] = /int|real|double|numeric/.test(ty) ? "1" : /time/.test(ty) ? "now()" : /bool/.test(ty) ? "false" : /json/.test(ty) ? "'{}'" : "'seed'";
  }
  v.id = `'${o}'`;
  v.organization_id = "'demo-org'";
  if ("slug" in v) delete v.slug;
  return `insert into ${t}(${Object.keys(v)}) values(${Object.values(v)});`;
};
const fresh = () => {
  let q = "";
  for (const [t, i] of [
    ["alerts", "al"],
    ["incidents", "in"],
    ["wazuh_agents", "ag"],
    ["vulnerabilities", "vu"],
    ["reports", "re"],
    ["notification_channels", "no"],
    ["wazuh_connections", "wa"],
  ])
    q += `delete from ${t} where id='${i}';` + seed(t, i);
  sql(
    q +
      "update wazuh_connections set api_url='http://localhost:1' where id='wa';delete from users where id='tmpu';insert into users(id,email,role,organization_id) values('tmpu','tmp@x.test','analyst','demo-org')",
  );
};
fresh();
check("note", (await call("user_anaA", "POST", "/incidents/in/notes", { content: "secretnote" })).status, 201);
check("analysis", (await call("user_anaA", "POST", "/alerts/al/analysis")).status, 200);
check("inc analysis", (await call("user_anaA", "POST", "/incidents/in/analysis")).status, 200);
check("vuln analysis", (await call("user_anaA", "POST", "/vulnerabilities/vu/analysis")).status, 200);
const chat = await call("user_anaA", "POST", "/ai/chat", { message: "hi" });
check("chat", chat.status, 200);
const cv = chat.json.conversationId;
check("own chat continues", (await call("user_anaA", "POST", "/ai/chat", { message: "more", conversationId: cv })).status, 200);
check("own chat read", (await call("user_anaA", "GET", `/ai/conversations/${cv}/messages`)).json.length, 4);
for (const u of ["user_ana2A", "user_admA", "user_admB"]) {
  check("chat read " + u, (await call(u, "GET", `/ai/conversations/${cv}/messages`)).status, 404);
  check("chat write " + u, (await call(u, "POST", "/ai/chat", { message: "x", conversationId: cv })).status, 404);
}
// org B admin versus A's records
const ids = { "/alerts": "al", "/incidents": "in", "/agents": "ag", "/vulnerabilities": "vu", "/reports": "re", "/wazuh-connections": "wa" };
for (const [p, i] of Object.entries(ids)) {
  check("B get " + p, (await call("user_admB", "GET", `${p}/${i}`)).status, 404);
  check("A get " + p, (await call("user_admA", "GET", `${p}/${i}`)).status, 200);
}
for (const [m, p, b] of [
  ["PATCH", "/alerts/al", { status: "resolved" }],
  ["POST", "/alerts/al/analysis"],
  ["PATCH", "/incidents/in", { title: "h" }],
  ["POST", "/incidents/in/notes", { content: "h" }],
  ["POST", "/incidents/in/analysis"],
  ["PATCH", "/vulnerabilities/vu", { status: "fixed" }],
  ["POST", "/vulnerabilities/vu/analysis"],
  ["PATCH", "/wazuh-connections/wa", { name: "h" }],
  ["POST", "/wazuh-connections/wa/test"],
  ["POST", "/wazuh-connections/wa/sync"],
  ["PATCH", "/notification-channels/no", { name: "h" }],
  ["PATCH", "/users/tmpu", { role: "admin" }],
  ["GET", "/alerts/al/analysis"],
  ["GET", "/incidents/in/analysis"],
  ["GET", "/organizations/demo-org"],
  ["PATCH", "/organizations/demo-org", { name: "h" }],
])
  check("B " + m + p, (await call("user_admB", m, p, b)).status, 404);
for (const p of ["/reports/re", "/notification-channels/no", "/wazuh-connections/wa", "/users/tmpu"]) {
  await call("user_admB", "DELETE", p);
}
check(
  "A rows survive",
  sql(
    "select (select count(*) from reports where id='re')+(select count(*) from notification_channels where id='no')+(select count(*) from wazuh_connections where id='wa')+(select count(*) from users where id='tmpu')",
  ),
  "4",
);
check("timeline B", (await call("user_admB", "GET", "/incidents/in/timeline")).json, []);
for (const p of ["/alerts", "/incidents", "/vulnerabilities"])
  check("orgId ignored " + p, (await call("user_admB", "GET", p + "?orgId=demo-org")).json.total, 0);
check(
  "orgId ignored users",
  (await call("user_admB", "GET", "/users?orgId=demo-org")).json.map((u) => u.email),
  ["admb@x.test"],
);
check("platform orgId", (await call("user_plat", "GET", "/users?orgId=" + B)).json.length, 1);
check(
  "orgs B sees",
  (await call("user_admB", "GET", "/organizations")).json.map((o) => o.id),
  [B],
);
check("orgs plat sees", (await call("user_plat", "GET", "/organizations")).json.length, 2);
sql(`insert into incidents(id,organization_id,title) values('inB','${B}','t')`);
check("link foreign incident", (await call("user_anaA", "PATCH", "/alerts/al", { incidentId: "inB" })).status, 400);
check("link own", (await call("user_anaA", "PATCH", "/alerts/al", { incidentId: "in" })).status, 200);
// role matrix: minimum rank per route
const U = ["user_audA", "user_anaA", "user_mgrA", "user_admA"];
const MX = [
  [1, "PATCH", "/alerts/al", { status: "new" }],
  [1, "POST", "/incidents", { title: "t" }],
  [1, "PATCH", "/incidents/in", { title: "t" }],
  [1, "POST", "/incidents/in/notes", { content: "n" }],
  [1, "PATCH", "/vulnerabilities/vu", { status: "open" }],
  [1, "POST", "/alerts/al/analysis"],
  [1, "POST", "/ai/chat", { message: "x" }],
  [1, "POST", "/reports", { type: "daily", period: "2026-01-01" }],
  [1, "POST", "/mitre/technique/T1110/analysis"],
  [2, "POST", "/rule-tuning/run"],
  [2, "DELETE", "/reports/re"],
  [2, "GET", "/notification-channels"],
  [2, "POST", "/notification-channels", { name: "n", type: "slack", url: "https://hooks.slack.com/services/x" }],
  [2, "PATCH", "/notification-channels/no", { name: "n" }],
  [2, "POST", "/notification-channels/no/test"],
  [2, "DELETE", "/notification-channels/no"],
  [3, "GET", "/wazuh-connections"],
  [3, "GET", "/wazuh-connections/wa"],
  [3, "POST", "/wazuh-connections", { name: "n", apiUrl: "http://localhost:1", username: "u", password: "p" }],
  [3, "PATCH", "/wazuh-connections/wa", { name: "n" }],
  [3, "POST", "/wazuh-connections/wa/test"],
  [3, "POST", "/wazuh-connections/wa/sync"],
  [3, "DELETE", "/wazuh-connections/wa"],
  [3, "POST", "/users/invite", { email: "n@x.test" }],
  [3, "PATCH", "/users/tmpu", { role: "manager" }],
  [3, "DELETE", "/users/tmpu"],
  [3, "PATCH", "/organizations/demo-org", { name: "A" }],
  [4, "POST", "/organizations", { name: "q" }],
  [4, "DELETE", "/organizations/demo-org"],
];
for (const [min, m, p, b] of MX)
  for (let i = 0; i < 4; i++) {
    fresh();
    const r = await call(U[i], m, p, b);
    check(`${U[i]} ${m} ${p}`, i >= min ? (r.status >= 200 && r.status < 300 ? "ok" : r.status) : r.status, i >= min ? "ok" : 403);
  }
for (const p of [
  "/alerts",
  "/incidents",
  "/vulnerabilities",
  "/agents",
  "/dashboard",
  "/users",
  "/reports",
  "/security-score",
  "/mitre/heatmap",
  "/organizations",
])
  for (const u of U) check(u + " read " + p, (await call(u, "GET", p)).status, 200);
check("self demote", (await call("user_admA", "PATCH", "/users/user_admA", { role: "analyst" })).status, 400);
check("self delete", (await call("user_admA", "DELETE", "/users/user_admA")).status, 400);
check("bad role patch", (await call("user_admA", "PATCH", "/users/tmpu", { role: "root" })).status, 400);
sql("update users set role='auditor' where id='user_plat'");
check("platform admin keeps admin", (await call("user_plat", "GET", "/wazuh-connections")).status, 200);
await call("user_admA", "PATCH", "/users/user_anaA", { role: "auditor" });
check("demotion immediate", (await call("user_anaA", "POST", "/reports")).status, 403);
await call("user_admA", "DELETE", "/users/user_mgrA");
check("removed user locked out", (await call("user_mgrA", "GET", "/alerts")).status, 403);
check("no login", (await call(null, "GET", "/users/me")).status, 401);

finish();
