import http from "node:http";
import { addAdmins, call, check, countLoggedErrors, finish, sql, startApp } from "../support/app.mjs";

addAdmins();
sql("insert into users(id,email,role,organization_id) values('user_v','v@x','auditor','demo-org')");

const sent = [];
let turns = [],
  noTools = false;
http
  .createServer((q, r) => {
    let b = "";
    q.on("data", (c) => (b += c)).on("end", () => {
      const body = JSON.parse(b);
      sent.push(body);
      r.setHeader("content-type", "application/json");
      if (noTools && body.tools) {
        r.statusCode = 400;
        return r.end(JSON.stringify({ error: { message: "tiny does not support tools" } }));
      }
      let t = turns.length > 1 ? turns.shift() : turns[0];
      if (typeof t === "function") t = t(body);
      const message =
        typeof t === "string"
          ? { role: "assistant", content: t }
          : {
              role: "assistant",
              content: null,
              tool_calls: t.map(([n, a], i) => ({
                id: "c" + i,
                type: "function",
                function: { name: n, arguments: typeof a === "string" ? a : JSON.stringify(a) },
              })),
            };
      r.end(JSON.stringify({ id: "x", object: "chat.completion", choices: [{ index: 0, message, finish_reason: "stop" }] }));
    });
  })
  .listen(5645);
let allowed = 0;
await startApp({ port: 3129, env: { OPENAI_API_KEY: "k", OPENAI_BASE_URL: "http://127.0.0.1:5645/v1" } });

sql("update organizations set name='Acme Bank' where id='demo-org'");
sql(
  "insert into wazuh_agents(id,organization_id,connection_id,name,status,os,ip) values('c:1','demo-org','c','web-01','active','Ubuntu','10.1.1.1'),('c:2','demo-org','c','db-01','disconnected','Debian','10.1.1.2'),('d:1','orgB','d','secretbox','active','X','10.9.9.9')",
);
sql(
  "insert into alerts(id,organization_id,connection_id,rule_id,rule_name,description,agent_id,agent_name,source_ip,severity,mitre_technique_id,incident_id,raw_log,false_positive,timestamp) select 'c:'||g,'demo-org','c','5710','sshd brute force','from 203.0.113.7 '||repeat('z',400),'c:1','web-01','203.0.113.7',case when g<=5 then 'critical' else 'low' end,'T1110',case when g=1 then '11111111-2222-4333-8444-555555555555' end,'RAWLOG-SECRET',g=30,now()-g*interval '1 hour' from generate_series(1,30) g",
);
sql(
  "insert into alerts(id,organization_id,connection_id,rule_id,rule_name,description,agent_id,agent_name) values('d:1','orgB','d','1','OTHERORG rule','OTHERORG','d:1','secretbox'),('c:x','demo-org','c','100%','odd_name 50%','d','c:2','db-01')",
);
sql(
  "insert into incidents(id,organization_id,title,priority,assignee_name) values('11111111-2222-4333-8444-555555555555','demo-org','Break-in on web-01','high','Zed'),('i2','orgB','OTHERORG','high',null)",
);
sql(
  "insert into incident_notes(id,incident_id,organization_id,content,author_id,author_name) values('n','11111111-2222-4333-8444-555555555555','demo-org','NOTE-SECRET','x','x')",
);
sql(
  "insert into vulnerabilities(id,organization_id,connection_id,cve_id,title,agent_id,agent_name,package_name,package_version,severity,cvss_score,status) values('v1','demo-org','c','CVE-2024-1','t','c:1','web-01','openssl','1.0','critical',9.8,'open'),('v2','demo-org','c','CVE-2024-2','t','c:1','web-01','bash','1.0','low',2,'open'),('v3','demo-org','c','CVE-2024-3','t','c:1','web-01','bash','1.0','low',2,'fixed'),('v4','orgB','d','CVE-OTHER','t','d:1','secretbox','x','1','low',2,'open')",
);
let r, seen;
const res = () =>
  sent
    .at(-1)
    .messages.filter((m) => m.role === "tool")
    .map((m) => JSON.parse(m.content));
const ask = async (calls, msg = "q", u) => {
  turns = [calls, "done"];
  const x = await call("POST", "/ai/chat", { message: msg }, u);
  return x;
};
r = await ask([["list_alerts", { severities: ["critical"], limit: 2 }]]);
let a = res()[0];
check("list", [r.status, r.json.content, r.json.lookedUp, a.total, a.alerts.length, a.alerts[0].severity], [200, "done", ["alerts"], 5, 2, "critical"]);
check("hidden", [a.alerts[0].computer, a.alerts[0].sourceIp, /^from EXTERNAL_IP_1 z+…$/.test(a.alerts[0].description)], ["COMPUTER_1", "EXTERNAL_IP_1", true]);
check(
  "nothing leaks",
  ["web-01", "203.0.113", "RAWLOG", "NOTE-S", "Acme"].filter((x) => JSON.stringify(sent).includes(x)),
  [],
);
check(
  "stored",
  (await call("GET", `/ai/conversations/${r.json.conversationId}/messages`)).json.map((m) => m.lookedUp),
  [[], ["alerts"]],
);
await ask([["list_alerts", { sourceIp: "EXTERNAL_IP_1", computer: "COMPUTER_1", limit: 20 }]], "what about 203.0.113.7 on web-01?");
check("real values searched", [res()[0].total, sent.at(-1).messages.some((m) => JSON.stringify(m).includes("203.0"))], [29, false]);
await ask([
  ["count_alerts", { groupBy: "severity" }],
  ["count_alerts", { groupBy: "computer", includeFalsePositives: true }],
  ["count_alerts", { groupBy: "technique", severities: ["high"] }],
]);
check(
  "count",
  res().map((x) => [x.total, ...x.groups.map((g) => Object.values(g).slice(0, 2))]),
  [[30, ["low", 25], ["critical", 5]], [31, ["COMPUTER_1", 30], ["COMPUTER_2", 1]], [0]],
);
await ask([
  ["list_incidents", {}],
  ["list_incidents", { id: "11111111-2222-4333-8444-555555555555" }],
  ["list_incidents", { id: "i2" }],
]);
a = res();
check(
  "incidents",
  [a[0].total, a[0].incidents[0].title, a[1].incident.assignee, a[1].latestAlerts.length, a[2].total],
  [1, "Break-in on COMPUTER_1", "Zed", 1, 0],
);
await ask([
  ["list_vulnerabilities", { severities: null, computer: "" }],
  ["list_vulnerabilities", { cve: "cve-2024-3", status: "fixed" }],
  ["list_computers", { status: "disconnected" }],
  ["list_computers", { name: "secretbox" }],
]);
a = res();
check(
  "others",
  [a[0].vulnerabilities.map((v) => v.cve), a[1].total, a[2].computers.map((c) => [c.name, c.ip]), a[3].total],
  [["CVE-2024-1", "CVE-2024-2"], 1, [["COMPUTER_2", "INTERNAL_IP_1"]], 0],
);
await ask([
  ["list_alerts", { text: "50%" }],
  ["list_alerts", { text: "odd%name" }],
  ["list_alerts", { text: "'; drop table alerts;--" }],
  ["list_alerts", { from: new Date(Date.now() - 3 * 36e5 - 6e4).toISOString() }],
]);
check(
  "search",
  res().map((x) => x.total),
  [1, 0, 0, 4],
);
await ask([
  ["list_alerts", "{bad"],
  ["delete_alert", { id: "c:1" }],
  ["list_alerts", { severities: ["huge"] }],
  ["list_alerts", { limit: 500 }],
  ["list_alerts", { from: "yesterday" }],
]);
check(
  "bad calls",
  res().map((x) => typeof x.error),
  Array(5).fill("string"),
);
await ask(Array(7).fill(["list_computers", {}]));
check(
  "at most five",
  res().map((x) => !!x.error),
  [false, false, false, false, false, true, true],
);
await ask([
  ["list_alerts", "[]"],
  ["list_alerts", "null"],
  ["list_alerts", "5"],
]);
check(
  "odd arguments",
  res().map((x) => x.total),
  [30, 30, 30],
);
check(
  "nothing from others",
  ["OTHERORG", "CVE-OTHER", "secretbox"].filter((x) => JSON.stringify(sent.map((s) => s.messages.filter((m) => m.role === "tool"))).includes(x)),
  [],
);
await ask(
  [
    ["list_alerts", {}],
    ["list_incidents", {}],
  ],
  "q",
  "user_b",
);
check(
  "other org",
  res().map((x) => x.total),
  [1, 1],
);
const n = sent.length;
turns = [(b) => (b.tool_choice === "none" ? "stopped" : [["list_computers", {}]])];
r = await call("POST", "/ai/chat", { message: "loop" });
check("stops", [r.json.content, sent.length - n], ["stopped", 6]);
noTools = true;
turns = ["plain"];
r = await call("POST", "/ai/chat", { message: "x" });
check(
  "model without lookups",
  [
    r.status,
    /^plain/.test(r.json.content),
    /cannot look things up/.test(r.json.content),
    r.json.lookedUp,
    /You cannot see the alerts/.test(sent.at(-1).messages[1].content),
  ],
  [200, true, true, [], true],
);
check("data unchanged", [sql("select count(*) from alerts"), sql("select count(*) from incidents")], ["32", "2"]);

check("errors", countLoggedErrors(), allowed);

finish();
