import http from "node:http";
import { addAdmins, call, check, countLoggedErrors, finish, sql, startApp } from "../support/app.mjs";

addAdmins();
const sent = [];
let answer = () => JSON.stringify(aiReply);
let aiReply = {
  summary: "AI sum",
  threatDescription: "t",
  businessImpact: "b",
  investigationSteps: ["i"],
  remediationPlan: ["r"],
  recommendedActions: ["x"],
  containmentActions: ["c"],
  affectedAssets: ["web"],
  analystNotes: "n",
  executiveSummary: "e",
  confidenceScore: 0.8,
  severity: "high",
};
http
  .createServer((q, r) => {
    let b = "";
    q.on("data", (c) => (b += c)).on("end", () => {
      r.setHeader("content-type", "application/json");
      const body = JSON.parse(b);
      sent.push(body);
      const reply = answer(body);
      r.end(
        JSON.stringify({ id: "x", object: "chat.completion", choices: [{ index: 0, message: { role: "assistant", content: reply }, finish_reason: "stop" }] }),
      );
    });
  })
  .listen(5635);
sql("insert into users(id,email,role,organization_id) values('user_v','v@x','auditor','demo-org')");

await startApp({ port: 3113, env: { OPENAI_API_KEY: "k", OPENAI_BASE_URL: "http://127.0.0.1:5635/v1" } });

const last = () =>
  sent
    .at(-1)
    .messages.map((m) => m.content)
    .join("\n");
const LEAK = (n, ...xs) =>
  check(
    "leak " + n,
    xs.filter((x) => last().toLowerCase().includes(x.toLowerCase())),
    [],
  );
const HAS = (n, ...xs) =>
  check(
    "has " + n,
    xs.filter((x) => !last().includes(x)),
    [],
  );
sql("insert into organizations(id,name,slug) values('demo-org','Acme Bank','acme') on conflict(id) do update set name='Acme Bank'");
sql("update users set name='Anna Kovács',email='anna@acmebank.com' where id='user_a'");
sql(
  "insert into wazuh_connections(id,organization_id,name,api_url,indexer_url,username,password_hash) values('c','demo-org','n','https://siem.acme-sec.net:55000','https://10.9.9.9:9200','u','x')",
);
sql(
  "insert into wazuh_agents(id,organization_id,connection_id,name) values('c:1','demo-org','c','web-01'),('c:2','demo-org','c','web'),('c:3','demo-org','c','DESKTOP-ANNA'),('c:9','orgB','c','otherbox')",
);
const desc = `Failed password for root from 203.0.113.7 port 22 on WEB-01; then user=jdoe at /home/jsmith/x, C:\\Users\\mbrown\\a.exe, ACME\\svc_sql$ mail bob@acmebank.com via vpn.acmebank.com fe80::a1b2 2001:db8::5 aa:bb:cc:dd:ee:ff db.corp.local password=Hunter2! "token": "tok-998877" Bearer abcdefgh12345 https://u:pw77@x.test/ at 12:30:45 std::vector v1.2.3 web-0123 webmail Acme Bank anna kovács 127.0.0.1`;
sql(
  `insert into alerts(id,organization_id,connection_id,rule_id,rule_name,description,agent_id,agent_name,agent_ip,source_ip,mitre_tactic,mitre_technique,mitre_technique_id,incident_id) values('demo-org:a1','demo-org','c','5710','sshd on web-01',$q$${desc}$q$,'c:000','wazuh-master','10.1.2.3','203.0.113.7','Credential Access','Brute Force','T1110','i1')`,
);
answer = (b) => {
  const t = b.messages.at(-1).content,
    comp = t.match(/Agent: (\S+)/)?.[1],
    ip = t.match(/Source IP: (\S+)/)?.[1],
    w = t.match(/USER_\d+(?= mail)/)?.[0];
  return JSON.stringify({ ...aiReply, summary: `Isolate ${comp}, block ${ip} and COMPUTER_99`, affectedAssets: [comp], analystNotes: w });
};
const A = "/alerts/" + encodeURIComponent("demo-org:a1") + "/analysis";
let r = await call("POST", A);
check("alert", r.status, 200);
LEAK(
  "alert",
  "web-01;",
  "root",
  "203.0.113",
  "10.1.2",
  "wazuh-master",
  "jdoe",
  "jsmith",
  "mbrown",
  "svc_sql",
  "acmebank",
  "fe80",
  "2001:db8",
  "aa:bb",
  "corp.local",
  "hunter2",
  "tok-99",
  "abcdefgh",
  "pw77",
  "acme",
  "kovács",
);
HAS(
  "alert",
  "12:30:45",
  "std::vector",
  "v1.2.3",
  "web-0123",
  "webmail",
  "127.0.0.1",
  "/home/USER_",
  "password=SECRET",
  "Brute Force",
  "T1110",
  "Rule: sshd on COMPUTER_",
);
const d = last();
const ip = d.match(/Source IP: (\S+)/)[1];
check(
  "same ip same name",
  [/^EXTERNAL_IP_\d$/.test(ip), /for USER_\d+ from (\S+) port/.exec(d)[1], /Agent: COMPUTER_\d \(INTERNAL_IP_\d\)/.test(d)],
  [true, ip, true],
);
check(
  "real values back",
  [r.json.summary, r.json.affectedAssets, r.json.analystNotes],
  ["Isolate wazuh-master, block 203.0.113.7 and COMPUTER_99", ["wazuh-master"], "ACME\\svc_sql$"],
);
check("stored", (await call("GET", A)).json.summary, r.json.summary);
sql(
  `insert into incidents(id,organization_id,title,description,priority) values('i1','demo-org','Break-in on DESKTOP-ANNA','Anna Kovács saw 192.168.4.4','high')`,
);
answer = () => JSON.stringify({ executiveSummary: "On COMPUTER_1 by USER_1", immediateActions: ["INTERNAL_IP_1"] });
r = await call("POST", "/incidents/i1/analysis");
check("incident", [r.status, r.json.summary, r.json.details.immediateActions], [200, "On DESKTOP-ANNA by Anna Kovács", ["192.168.4.4"]]);
LEAK("incident", "desktop-anna", "kovács", "192.168");
HAS("incident", "T1110 (Brute Force)", "Priority: high");
sql(
  "insert into vulnerabilities(id,organization_id,connection_id,cve_id,title,agent_id,agent_name,package_name,package_version,fixed_version) values('v1','demo-org','c','CVE-2024-1','Bug near 10.0.0.8','c:1','web-01','web','10.0.0.1','10.0.0.2')",
);
answer = () => '{"riskAssessment":"ok"}';
r = await call("POST", "/vulnerabilities/v1/analysis");
check("vuln", r.status, 200);
HAS("vuln", "Package: web 10.0.0.1 → fixed in: 10.0.0.2", "CVE-2024-1");
LEAK("vuln", "10.0.0.8");
answer = () => '{"narrative":"n"}';
r = await call("POST", "/mitre/technique/T1110/analysis", {});
check("mitre", r.status, 200);
HAS("mitre", "T1110 - Brute Force", "1 total alerts");
r = await call("POST", "/mitre/technique/T7777/analysis", { techniqueName: "x on web-01" });
LEAK("mitre name", "web-01");
answer = () =>
  JSON.stringify({
    recommendations: [{ ruleId: "5710", ruleName: "sshd on COMPUTER_1", action: "keep", priority: "low", reason: "r", suggestedChange: "s", metrics: {} }],
  });
r = await call("POST", "/rule-tuning/run");
check("tuning", r.status < 300, true);
LEAK("tuning", "web-01");
HAS("tuning", '"ruleName": "sshd on COMPUTER_1"', '"ruleId": "5710"');
check(
  "tuning back",
  sql("select recommendations like '%sshd on web-01%' and ai_model_used='gpt-4o-mini' from rule_tuning_recommendations order by created_at desc limit 1"),
  "t",
);
let k = 0;
answer = () => "{}";
answer = (b) => `Check COMPUTER\\_1 ${++k}`;
r = await call("POST", "/ai/chat", { message: "Is web-01 ok? otherbox COMPUTER_1" });
check("chat", [r.status, r.json.content], [200, "Check web-01 1"]);
LEAK("chat", "web-01");
HAS("chat", "New alerts: 1", "otherbox computer_1");
const cid = r.json.conversationId;
for (let i = 2; i <= 13; i++) r = await call("POST", "/ai/chat", { message: "q" + i + " about web-01", conversationId: cid });
check("latest message is sent", [sent.at(-1).messages.at(-1).content, sent.at(-1).messages.length], ["q13 about COMPUTER_1", 13]);
LEAK("chat history", "web-01");
check(
  "explained",
  sent.every((b) => b.messages[0].content.includes("placeholders")),
  true,
);
answer = () => '{"executiveSummary":"ok"}';
for (const [n, x] of [
  ["colons", ":".repeat(9e4)],
  ["dots", "a.".repeat(45e3)],
  ["letters", "a".repeat(9e4)],
  ["digits", "1.".repeat(45e3)],
  ["slashes", "user".repeat(2e4)],
  ["quotes", 'user "'.repeat(1e4)],
]) {
  const I = (await call("POST", "/incidents", { title: "t", description: x, priority: "low" })).json.id;
  const t = Date.now();
  r = await call("POST", "/incidents/" + I + "/analysis");
  const ms = Date.now() - t;
  check("fast " + n, [r.status, ms < 1500], [200, true]);
  if (ms >= 1500) console.log(ms);
}
const n0 = sent.length;
sql("alter table wazuh_agents rename to wazuh_agents_x");
r = await call("POST", A);
sql("alter table wazuh_agents_x rename to wazuh_agents");
check("names unknown: nothing sent", [r.status, sent.length - n0], [500, 0]);
check("errors", countLoggedErrors(), 1);

finish();
