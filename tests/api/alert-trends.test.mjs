import { addAdmins, call, check, countLoggedErrors, finish, sql, startApp } from "../support/app.mjs";

addAdmins();
sql("insert into users(id,email,role,organization_id) values('user_v','v@x','auditor','demo-org')");

await startApp({ port: 3112 });

const T = async (q, u) => await call("GET", "/dashboard/threat-trends?" + q, null, u);
const add = (id, ts, sev = "high", org = "demo-org") =>
  sql(
    `insert into alerts(id,organization_id,connection_id,rule_id,rule_name,description,severity,agent_id,agent_name,timestamp) values('${id}','${org}','c','1','r','d','${sev}','a','a','${ts}')`,
  );
const day = (o, h) => {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + o);
  return d.toISOString().slice(0, 10) + (h ? "T" + h + "Z" : "");
};
let r = await T("");
check("empty default", [r.status, r.json.length, r.json.every((d) => !d.high)], [200, 7, true]);
check("ends today", [r.json[0].date, r.json[6].date], [day(-6), day(0)]);
add("1", day(-1, "23:30:00"));
add("2", day(-1, "00:30:00"), "critical");
add("3", day(-6, "00:00:00"), "low");
add("4", day(-7, "23:59:59"), "low");
add("5", day(-1, "12:00:00"), "medium", "orgB");
const at = async (tz, d) => (await T("days=10&timeZone=" + encodeURIComponent(tz))).json.find((x) => x.date === d);
r = (await T("days=7")).json;
check("edges", [r[0].low, r[5].high, r[5].critical, r[5].medium], [1, 1, 1, 0]);
let a = await at("Asia/Kolkata", day(-1)),
  b = await at("Asia/Kolkata", day(0));
check("kolkata", [a.critical, a.high, b?.high], [1, 0, 1]);
a = await at("America/New_York", day(-2));
check("new york", a.critical, 1);
for (const z of ["Nope/Zone", "+02:00", "UTC'; drop table alerts", ""]) check("bad " + z, (await T("timeZone=" + encodeURIComponent(z))).status, 400);
check("array", (await T("timeZone=UTC&timeZone=UTC")).status, 400);
for (const z of ["Europe/Kyiv", "Asia/Calcutta", "America/Argentina/Buenos_Aires", "Etc/GMT+5", "GMT"])
  check("zone " + z, (await T("timeZone=" + encodeURIComponent(z))).status, 200);
// Every name a browser can report, on every PostgreSQL server
const failedZones = [];
for (const zone of [...Intl.supportedValuesOf("timeZone"), "US/Pacific", "EST5EDT"]) {
  if ((await T("days=1&timeZone=" + encodeURIComponent(zone))).status !== 200) failedZones.push(zone);
}
check("all time zones", failedZones, []);
check("old and new name give the same result", (await T("timeZone=Asia/Calcutta")).json, (await T("timeZone=Asia/Kolkata")).json);
check("caps", [(await T("days=99999")).json.length, (await T("days=-3")).json.length], [90, 1]);
check(
  "sums match",
  (await T("days=90&timeZone=Pacific/Kiritimati")).json.reduce((s, d) => s + d.critical + d.high + d.medium + d.low, 0),
  4,
);
check("org B", (await T("", "user_b")).json[5].medium, 1);
check("errors", countLoggedErrors(), 0);

finish();
