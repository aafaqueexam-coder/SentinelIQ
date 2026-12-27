import { addAdmins, call, check, countLoggedErrors, finish, sql, startApp } from "../support/app.mjs";

addAdmins();
sql("insert into users(id,email,role,organization_id) values('user_v','v@x','auditor','demo-org')");

await startApp({ port: 3121 });

sql(
  "insert into users(id,email,role,organization_id) values('user_ra','ra@x','analyst','demo-org'),('user_rv','rv@x','auditor','demo-org'),('user_rm','rm@x','manager','demo-org'),('user_rb','rb@x','admin','orgB') on conflict do nothing",
);
const N = (b, u = "user_ra") => call("POST", "/reports", b, u),
  D = (id, u = "user_ra") => call("GET", "/reports/" + id, null, u);
const mk = async (type, period, timeZone = "America/New_York", u) => {
  const r = await N({ type, period, timeZone }, u);
  if (r.status !== 201) console.log(r.status, r.text);
  return (await D(r.json.id, u)).json;
};
let r, d;
let n = 0;
const al = (t, o = {}) => {
  const a = { sev: "low", st: "new", fp: false, rule: "1", agent: "a1", name: "web", ip: null, org: "demo-org", ...o };
  sql(
    `insert into alerts(id,organization_id,connection_id,rule_id,rule_name,description,severity,status,false_positive,agent_id,agent_name,source_ip,timestamp) values('r${++n}','${a.org}','c','${a.rule}','rule ${a.rule}','d','${a.sev}','${a.st}',${a.fp},'${a.agent}','${a.name}',${a.ip ? `'${a.ip}'` : "null"},'${t}')`,
  );
};
for (const b of [
  undefined,
  {},
  { type: "yearly", period: "2026-01-01" },
  { type: "daily" },
  { type: "daily", period: "2026-02-30" },
  { type: "daily", period: "0000-01-01" },
  { type: "daily", period: "2026-1-1" },
  { type: "daily", period: 5 },
  { type: "daily", period: "2999-01-01" },
  { type: "daily", period: "2026-01-01", timeZone: "Mars" },
  { type: "daily", period: "2026-01-01", timeZone: "+02:00" },
  { type: "daily", period: "2026-01-01", timeZone: 7 },
])
  check("bad " + JSON.stringify(b), (await N(b)).status, 400);
check("auditor cannot create", (await N({ type: "daily", period: "2026-01-01" }, "user_rv")).status, 403);
check("nothing saved", sql("select count(*) from reports"), "0");
d = await mk("daily", "2026-01-01");
check(
  "no server",
  [d.content.gaps.length, /No Wazuh server/.test(d.content.gaps[0]), d.content.securityScore, d.content.alerts.previousTotal],
  [1, true, null, null],
);
// Week of March 2 to 8, 2026: clocks change on Sunday in New York, so it ends at 04:00 UTC and starts at 05:00 UTC
sql(
  "insert into wazuh_connections(id,organization_id,name,api_url,username,password_hash,created_at,alerts_read_until,vulnerabilities_read_at,agent_count) values('c','demo-org','Main','http://localhost:1','u','v1:x','2026-01-01',now(),now(),2)",
);
al("2026-03-02T04:59:59Z", { sev: "critical" });
al("2026-03-02T05:00:00Z", { sev: "critical", ip: "9.9.9.9" });
al("2026-03-09T03:59:59Z", { sev: "high", ip: "9.9.9.9", agent: "a2", name: "web" });
al("2026-03-09T04:00:00Z", { sev: "high" });
al("2026-03-05T12:00:00Z", { sev: "medium", fp: true, st: "resolved", rule: "2" });
al("2026-03-05T12:00:00Z", { sev: "low", st: "resolved", rule: "2" });
al("2026-03-05T12:00:00Z", { rule: "2", ip: "8.8.8.8" });
al("2026-03-05T12:00:00Z", { org: "orgB", sev: "critical" });
sql(
  "insert into incidents(id,organization_id,title,status,priority,created_at,resolved_at) values('i1','demo-org','In','open','high','2026-03-04',null),('i2','demo-org','Old, solved now','resolved','low','2026-01-04','2026-03-05'),('i3','demo-org','After','open','low','2026-03-10',null),('i4','demo-org','Reopened','investigating','low','2026-01-04',null),('i5','orgB','Secret B','open','low','2026-03-04',null)",
);
sql(
  "insert into vulnerabilities(id,organization_id,connection_id,cve_id,title,agent_id,agent_name,severity,cvss_score,status,detected_at,patched_at) values('v1','demo-org','c','CVE-1','t','a1','w','critical',9.8,'open','2026-03-04',null),('v2','demo-org','c','CVE-1','t','a2','w','critical',9.8,'open','2026-01-04',null),('v3','demo-org','c','CVE-2','t','a1','w','low',2,'open','2026-01-04',null),('v4','demo-org','c','CVE-3','t','a1','w','high',8,'fixed','2026-01-04','2026-03-06'),('v5','orgB','c','CVE-B','t','a1','w','critical',10,'open','2026-03-04',null)",
);
d = await mk("weekly", "2026-03-05");
let c = d.content;
check("week", [d.period, c.from, c.to, c.isFinished, c.gaps], ["2026-03-02", "2026-03-02", "2026-03-08", true, []]);
const a = c.alerts;
check("alerts", [a.total, a.critical, a.high, a.medium, a.low, a.falsePositives, a.unresolved, a.previousTotal], [5, 1, 1, 1, 2, 1, 3, 1]);
check(
  "days",
  a.perDay.map((x) => [x.date.slice(8), x.critical + x.high + x.medium + x.low]),
  [
    ["02", 1],
    ["03", 0],
    ["04", 0],
    ["05", 3],
    ["06", 0],
    ["07", 0],
    ["08", 1],
  ],
);
check(
  "top",
  [a.topRules, a.topComputers, a.topSourceIps],
  [
    [
      { name: "rule 2", count: 3 },
      { name: "rule 1", count: 2 },
    ],
    [
      { name: "web", count: 4 },
      { name: "web", count: 1 },
    ],
    [
      { name: "9.9.9.9", count: 2 },
      { name: "8.8.8.8", count: 1 },
    ],
  ],
);
check("incidents", [c.incidents.opened, c.incidents.resolved, c.incidents.activeNow, c.incidents.list.map((i) => i.title)], [1, 1, 3, ["In"]]);
const so = (x) =>
  x && typeof x === "object"
    ? Array.isArray(x)
      ? x.map(so)
      : Object.fromEntries(
          Object.entries(x)
            .sort()
            .map(([k, v]) => [k, so(v)]),
        )
    : x;
check(
  "vulns",
  so(c.vulnerabilities),
  so({
    detected: 1,
    fixed: 1,
    openNow: { critical: 2, high: 0, medium: 0, low: 1 },
    worstOpen: [
      { cveId: "CVE-1", cvssScore: 9.8, computers: 2 },
      { cveId: "CVE-2", cvssScore: 2, computers: 1 },
    ],
  }),
);
check("score is set", typeof c.securityScore, "number");
check("no other org", /orgB|CVE-B|Secret/.test(JSON.stringify(d)), false);
for (const [day, from] of [
  ["2026-03-02", "2026-03-02"],
  ["2026-03-08", "2026-03-02"],
  ["2026-03-09", "2026-03-09"],
])
  check("week of " + day, (await mk("weekly", day)).period, from);
for (const [day, f, t] of [
  ["2026-02-14", "2026-02-01", "2026-02-28"],
  ["2024-02-29", "2024-02-01", "2024-02-29"],
  ["2025-12-31", "2025-12-01", "2025-12-31"],
]) {
  const m = (await mk("monthly", day)).content;
  check("month " + day, [m.from, m.to, m.alerts.perDay.length], [f, t, +t.slice(8)]);
}
d = await mk("daily", "2026-03-08");
check("short day", [d.content.alerts.total, d.content.alerts.perDay.length], [1, 1]);
d = await mk("daily", "2026-03-08", "Asia/Tokyo");
check("other zone", d.content.alerts.total, 0);
// The saved figures do not follow the data
const w = await mk("weekly", "2026-03-05");
sql("delete from alerts where rule_id='2'");
sql("update incidents set status='resolved' where id='i1'");
check("kept figures", (await D(w.id)).json, w);
// Missing data
sql("insert into alert_retention(organization_id,alerts_deleted_until) values('demo-org','2026-03-03')");
c = (await mk("weekly", "2026-03-05")).content;
check("deleted alerts", [c.gaps.length, /deleted automatically. Alerts up to March 2, 2026/.test(c.gaps[0]), c.alerts.previousTotal], [1, true, null]);
c = (await mk("weekly", "2026-03-12")).content;
check("compared with deleted", [c.gaps, c.alerts.previousTotal], [[], null]);
c = (await mk("weekly", "2026-03-19")).content;
check("later is fine", [c.gaps, c.alerts.previousTotal], [[], 1]);
sql("update alert_retention set alerts_deleted_until=null");
sql("update wazuh_connections set alerts_read_until='2026-03-07T12:00Z'");
c = (await mk("weekly", "2026-03-05")).content;
check("behind", [c.gaps.length, /only collected until March 7, 2026 at 7:00/.test(c.gaps[0])], [1, true]);
sql("update wazuh_connections set alerts_read_until=null");
c = (await mk("weekly", "2026-03-05")).content;
check("never read", [c.gaps, c.securityScore], [["No alerts were collected from Main yet."], null]);
sql("update wazuh_connections set alerts_read_until=now(),created_at='2026-03-12'");
c = (await mk("weekly", "2026-03-05")).content;
check("added later", [c.gaps.length, /added on March 11, 2026. Alerts from before March 4/.test(c.gaps[0])], [1, true]);
sql("update wazuh_connections set created_at='2026-01-01',alerts_read_until=now()-interval '5 minutes'");
const day = new Date().toISOString().slice(0, 10);
c = (await mk("monthly", day, "UTC")).content;
check("unfinished", [c.isFinished, c.gaps, c.alerts.previousTotal, c.alerts.perDay.at(-1).date], [false, [], null, day]);
// Old, empty reports and access
sql("insert into reports(id,organization_id,type,period,status,created_at) values('old','demo-org','daily','whatever','generating','2020-01-01')");
check("old", [(await D("old")).status, (await D("old")).json.content], [200, null]);
const list = (await call("GET", "/reports", null, "user_rv")).json;
check("list", [list.at(-1).id, list.some((x) => "content" in x)], ["old", false]);
check("auditor reads", (await D(w.id, "user_rv")).json.content.alerts.total, 5);
check("org b", [(await D(w.id, "user_rb")).status, (await call("GET", "/reports", null, "user_rb")).json.length], [404, 0]);
await call("DELETE", "/reports/" + w.id, null, "user_rb");
check("b cannot delete", (await D(w.id)).status, 200);
check(
  "analyst cannot delete",
  (await call("DELETE", "/reports/" + w.id)).status === 403 || (await call("DELETE", "/reports/" + w.id, null, "user_ra")).status,
  403,
);
await call("DELETE", "/reports/" + w.id, null, "user_rm");
check("deleted", (await D(w.id)).status, 404);
check("activity", sql("select count(*)>5 from audit_log where message like 'created the weekly report for 2026-03-%'"), "t");
sql(
  "insert into alerts(id,organization_id,connection_id,rule_id,rule_name,description,agent_id,agent_name,timestamp) select 'big'||g,'demo-org','c',g%50,'r','d',g%200,'a','2026-05-01'::timestamptz+g*interval '10 seconds' from generate_series(1,200000) g",
);
let t0 = Date.now();
d = await mk("monthly", "2026-05-10", "UTC");
t0 = Date.now() - t0;
console.log("200,000 alerts: " + t0 + " ms");
check("big", [d.content.alerts.total, t0 < 5000], [200000, true]);
// Browsers in India still use this old name
const india = { type: "daily", timeZone: "Asia/Calcutta" };
check("old name of a time zone", (await N({ ...india, period: "2026-01-01" })).status, 201);
check("schedule with an old name", (await call("POST", "/report-schedules", { ...india, hour: 7 }, "user_rm")).status, 201);
check("errors", countLoggedErrors(), 0);

finish();
