import { addAdmins, call, check, countLoggedErrors, finish, readLog, sql, startApp } from "../support/app.mjs";
import startThreatIntel from "../support/threat-intel.mjs";

addAdmins();
sql("insert into users(id,email,role,organization_id) values('user_v','v@x','auditor','demo-org')");

const st = startThreatIntel(5683, 5684);
let allowed = 0;
await startApp({ port: 3131, env: { ...st.env, ABUSEIPDB_API_KEY: "abkey", VIRUSTOTAL_API_KEY: "vtkey" } });

sql("insert into users(id,email,role,organization_id) values('user_n','n@x','analyst','demo-org')");
const add = (id, ip, org = "demo-org") =>
  sql(
    `insert into alerts(id,organization_id,connection_id,rule_id,rule_name,description,agent_id,agent_name,source_ip) values('${id}','${org}','c','1','r','d','a','w',${ip === null ? "null" : `'${ip}'`})`,
  );
add("pub", "45.155.205.7");
add("pub2", "45.155.205.7");
add("six", "2a02:4780::1");
add("none", null);
add("other", "45.155.205.7", "orgB");
add("new", "8.8.4.4");
const priv = [
  "10.0.0.1",
  "172.20.1.1",
  "192.168.1.1",
  "127.0.0.1",
  "100.64.0.1",
  "169.254.1.1",
  "0.0.0.0",
  "224.0.0.1",
  "255.255.255.255",
  "::1",
  "fe80::1",
  "fd00::1",
  "2001:db8::1",
  "::ffff:10.0.0.1",
  "1.2.3.4/../x",
  "evil.com",
];
priv.forEach((ip, i) => add("p" + i, ip));
const P = (id, u = "user_n") => call("POST", `/alerts/${id}/source-check`, undefined, u),
  G = (id, u = "user_n") => call("GET", `/alerts/${id}/source-check`, null, u);
let r;
r = await G("pub");
check(
  "before",
  [r.json.ip, r.json.canCheck, r.json.sources.map((s) => [s.source, s.isSetUp, s.result])],
  [
    "45.155.205.7",
    true,
    [
      ["abuseipdb", true, null],
      ["virustotal", true, null],
    ],
  ],
);
check("looking sends nothing", st.got.length, 0);
r = await P("pub");
const so = (o) => Object.entries(o).sort();
check(
  "check",
  [r.status, so(r.json.sources[0].result), so(r.json.sources[1].result)],
  [
    200,
    so({ owner: "Bad Hosting", country: "NL", reports: 41, abuseScore: 97, lastReportedAt: "2026-12-20T10:00:00.000Z" }),
    so({ owner: "AS Bad", country: "NL", vendors: 94, malicious: 12, suspicious: 2 }),
  ],
);
check("requests", st.got.map((g) => [g.host, g.path, g.key]).sort(), [
  ["api.abuseipdb.com", "/api/v2/check?ipAddress=45.155.205.7&maxAgeInDays=90", "abkey"],
  ["www.virustotal.com", "/api/v3/ip_addresses/45.155.205.7", "vtkey"],
]);
check("no key returned", /abkey|vtkey/.test(r.text), false);
await P("pub");
await P("pub2");
check("kept for a day", st.got.length, 2);
check("same address", (await G("pub2")).json.sources[0].result.abuseScore, 97);
check("auditor reads", (await G("pub", "user_v")).json.sources[0].result.abuseScore, 97);
check("auditor cannot check", (await P("pub", "user_v")).status, 403);
check(
  "other org separate",
  [(await G("other", "user_b")).json.sources[0].result, (await P("other")).status, (await G("pub", "user_b")).status],
  [null, 404, 404],
);
sql("update ip_checks set checked_at=now()-interval '25 hours'");
await P("pub");
check("old asked again", [st.got.length, sql("select count(*) from ip_checks")], [4, "2"]);
const n = st.got.length;
for (let i = 0; i < priv.length; i++) check("private " + priv[i], [(await P("p" + i)).status, (await G("p" + i)).json.canCheck], [400, false]);
check("no address", [(await P("none")).status, (await G("none")).json.ip], [400, null]);
check("nothing sent", st.got.length, n);
await P("six");
check(
  "ipv6",
  st.got
    .slice(-2)
    .map((g) => g.path)
    .sort(),
  ["/api/v2/check?ipAddress=2a02%3A4780%3A%3A1&maxAgeInDays=90", "/api/v3/ip_addresses/2a02%3A4780%3A%3A1"],
);
for (const [a, re] of [
  [[429, {}], /limit/],
  [[401, { errors: [{ detail: "abkey secret" }] }], /refused the key/],
  [[500, "x"], /status 500/],
  [[200, "not json"], /unreadable/],
  [[200, { data: null }], /cannot read/],
  [[200, []], /cannot read/],
  [[200, { data: { abuseConfidenceScore: "97", attributes: { last_analysis_stats: null } } }], /cannot read/],
]) {
  st.answer = () => a;
  r = await P("new");
  check(
    "error " + JSON.stringify(a),
    [r.status, r.json.sources.every((s) => re.test(s.error) && s.result === null), /secret/.test(r.text)],
    [200, true, false],
  );
}
st.answer = (q) => (q.headers.host.includes("virus") ? [404, {}] : null);
r = await P("new");
check("one works", [r.json.sources[0].result.abuseScore, /status 404/.test(r.json.sources[1].error)], [97, true]);
st.answer = () => [
  200,
  {
    data: {
      abuseConfidenceScore: 0,
      totalReports: -5,
      lastReportedAt: "never",
      countryCode: 5,
      isp: "x".repeat(999),
      attributes: { last_analysis_stats: { malicious: "9", harmless: 3 } },
    },
  },
];
sql("delete from ip_checks");
r = await P("pub");
check(
  "odd values",
  [
    r.json.sources[0].result.reports,
    r.json.sources[0].result.lastReportedAt,
    r.json.sources[0].result.country,
    r.json.sources[0].result.owner.length,
    r.json.sources[1].result.malicious,
    r.json.sources[1].result.vendors,
  ],
  [0, null, null, 200, 0, 3],
);
check("keys not in log", /abkey|vtkey/.test(readLog()), false);

check("errors", countLoggedErrors(), allowed);

finish();
