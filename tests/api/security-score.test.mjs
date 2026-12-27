import { addAdmins, call, check, countLoggedErrors, finish, sql, startApp, variant } from "../support/app.mjs";

addAdmins();
sql("insert into users(id,email,role,organization_id) values('user_v','v@x','auditor','demo-org')");

await startApp({ port: 3111 });

const S = async (u) => (await call("GET", "/security-score", null, u)).json,
  f = (s) => s.factors.map((x) => [x.computers, x.pointsLost]);
let s = await S();
check("nothing", [s.score, s.missing, s.factors], [null, ["agents", "alerts", "vulnerabilities"], []]);
sql("insert into wazuh_connections(id,organization_id,name,api_url,username,password_hash) values('c','demo-org','n','http://x','u','v')");
s = await S();
check("never synced", s.missing.length, 3);
sql(
  "insert into wazuh_agents(id,organization_id,connection_id,name,status) select 'c:'||lpad(g::text,3,'0'),'demo-org','c','a'||g,'active' from generate_series(1,9) g",
);
sql("update wazuh_connections set agent_count=9,last_sync_status='success'");
s = await S();
check("agents only", [s.score, s.missing], [null, ["alerts", "vulnerabilities"]]);
sql("update wazuh_connections set indexer_url='http://i',last_sync_status='failed'");
check("alerts never read", (await S()).missing, ["alerts", "vulnerabilities"]);
sql("update wazuh_connections set last_sync_status='success',alerts_read_until=now()");
check("quiet system", (await S()).missing, ["vulnerabilities"]);
sql("update wazuh_connections set vulnerabilities_read_at=now()");
s = await S();
check("perfect", [s.score, s.totalComputers, s.isOutdated], [100, 10, false]);
const al = (id, sev, a, st = "new", fp = false, org = "demo-org") =>
    sql(
      `insert into alerts(id,organization_id,connection_id,rule_id,rule_name,description,severity,agent_id,agent_name,status,false_positive,mitre_tactic,mitre_technique,mitre_technique_id) values('${id}','${org}','c','1','r','d','${sev}','${a}','a','${st}',${fp},'Reconnaissance','Scan','T1595')`,
    ),
  vu = (id, sev, a, st = "open") =>
    sql(
      `insert into vulnerabilities(id,organization_id,connection_id,cve_id,title,severity,agent_id,agent_name,status) values('${id}','demo-org','c','C','t','${sev}','${a}','a','${st}')`,
    );
al("1", "critical", "c:001");
al("2", "high", "c:001");
al("3", "high", "c:002");
al("4", "high", "c:002");
al("5", "medium", "c:003");
al("6", "critical", "c:004", "resolved");
al("7", "critical", "c:005", "new", true);
al("8", "critical", "c:000", "acknowledged");
al("9", "critical", "old:001");
al("b", "critical", "c:001", "new", false, "orgB");
s = await S();
check(
  "alerts",
  [s.score, f(s)],
  [
    90,
    [
      [2, 8],
      [1, 2],
      [0, 0],
      [0, 0],
      [0, 0],
    ],
  ],
);
vu("1", "critical", "c:001");
vu("2", "high", "c:001");
vu("3", "high", "c:003");
vu("4", "critical", "c:002", "fixed");
vu("5", "unknown", "c:006");
sql("update wazuh_agents set status='disconnected' where id='c:009'");
sql("update wazuh_agents set status='never_connected' where id='c:008'");
sql("update wazuh_agents set status='pending' where id='c:007'");
s = await S();
check(
  "all",
  [s.score, f(s)],
  [
    80,
    [
      [2, 8],
      [1, 2],
      [1, 4],
      [1, 2],
      [2, 4],
    ],
  ],
);
sql("update wazuh_connections set last_sync_status='failed'");
s = await S();
check("outdated", [s.score, s.isOutdated], [80, true]);
check("org B", (await S("user_b")).score, null);
check("auditor", (await S("user_v")).score, 80);
let d = (await call("GET", "/dashboard")).json;
check("dashboard", [d.totalAlerts, d.criticalAlerts, d.highAlerts, "securityScore" in d, "alertsChangePercent" in d], [7, 3, 3, false, false]);
sql(
  "insert into incidents(id,organization_id,title,status) values('1','demo-org','a','open'),('2','demo-org','a','investigating'),('3','demo-org','a','resolved')",
);
check("active incidents", (await call("GET", "/dashboard")).json.activeIncidents, 2);
for (const p of ["/compliance/nist/gaps", "/mitre/coverage", "/security-score/history", "/security-score/breakdown"])
  check("gone " + p, (await call("GET", p)).status, 404);
if (!variant) {
  const r = (await call("POST", "/mitre/technique/T1110/analysis", {})).json;
  check("no invented context", ["industryContext" in r.details, "detectionConfidence" in r.details, !!r.details.narrative], [false, false, true]);
}
sql(
  "insert into wazuh_agents(id,organization_id,connection_id,name,status) select 'c:x'||g,'demo-org','c','a'||g,'disconnected' from generate_series(1,2000) g",
);
s = await S();
check("one in many still shows", s.factors[2], { label: "Open critical vulnerabilities", computers: 1, maxPoints: 40, pointsLost: 1 });
sql(
  "insert into alerts(id,organization_id,connection_id,rule_id,rule_name,description,severity,agent_id,agent_name) select 'z'||id,'demo-org','c','1','r','d','critical',id,'a' from wazuh_agents",
);
sql(
  "insert into vulnerabilities(id,organization_id,connection_id,cve_id,title,severity,agent_id,agent_name) select 'z'||id,'demo-org','c','C','t','critical',id,'a' from wazuh_agents",
);
sql("update wazuh_agents set status='disconnected'");
s = await S();
check("worst case", s.score >= 0 && s.score <= 1, true);
check("errors", countLoggedErrors(), 0);

finish();
