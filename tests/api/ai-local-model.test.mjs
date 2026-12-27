import { execFileSync } from "node:child_process";
import http from "node:http";
import { addAdmins, call, check, countLoggedErrors, databaseUrl, finish, serverFile, sql, startApp } from "../support/app.mjs";

addAdmins();
sql("insert into users(id,email,role,organization_id) values('user_v','v@x','auditor','demo-org')");

const sent = [];
let answer = () => "{}",
  code = 200;
http
  .createServer((q, r) => {
    let b = "";
    q.on("data", (c) => (b += c)).on("end", () => {
      const body = JSON.parse(b);
      sent.push({ body, auth: q.headers.authorization, url: q.url });
      r.statusCode = code;
      r.setHeader("content-type", "application/json");
      r.end(
        code === 200
          ? JSON.stringify({
              id: "x",
              object: "chat.completion",
              choices: [{ index: 0, message: { role: "assistant", content: answer(body) }, finish_reason: "stop" }],
            })
          : "{}",
      );
    });
  })
  .listen(5640);
let allowed = 0;
await startApp({ port: 3127, env: { AI_BASE_URL: "http://127.0.0.1:5640/v1", AI_MODEL: "tiny:1b", OPENAI_API_KEY: "sk-secret" } });

sql(
  "insert into alerts(id,organization_id,connection_id,rule_id,rule_name,description,agent_id,agent_name) select 'a'||g,'demo-org','c','10','Rule ten','d','a','web-01' from generate_series(1,3) g",
);
sql("insert into incidents(id,organization_id,title,priority) values('i1','demo-org','T','high')");
sql(
  "insert into vulnerabilities(id,organization_id,connection_id,cve_id,title,agent_id,agent_name,package_name,package_version) values('v1','demo-org','c','CVE-1','t','a','web-01','p','1')",
);
let r;
const A = "/alerts/a1/analysis";
answer = () =>
  '<think>hmm {"x":1}</think>\n```json\n' +
  JSON.stringify({
    summary: "On COMPUTER_1",
    investigationSteps: "Look at it",
    remediationPlan: [{ step: "a", how: "b" }, 2],
    businessImpact: ["x", "y"],
    confidenceScore: "85",
  }) +
  "\n```";
r = await call("POST", A);
check(
  "messy",
  [r.status, r.json.summary, r.json.investigationSteps, r.json.remediationPlan, r.json.businessImpact, r.json.confidenceScore, r.json.aiModelUsed],
  [200, "On web-01", ["Look at it"], ["a: b", "2"], "x\ny", 0, "tiny:1b"],
);
check("own server", [sent[0].url, sent[0].body.model, sent[0].auth], ["/v1/chat/completions", "tiny:1b", "Bearer none"]);
check("stored", (await call("GET", A)).json.aiModelUsed, "tiny:1b");
answer = () => "I think you should look";
r = await call("POST", A);
check("no json", [r.status, /larger model/.test(r.json.error)], [502, true]);
answer = () => '{"foo":1}';
check("no fields", (await call("POST", A)).status, 502);
answer = () => "[]";
check("list", (await call("POST", A)).status, 502);
answer = () => "null";
check("null", (await call("POST", A)).status, 502);
check("old kept", (await call("GET", A)).json.summary, "On web-01");
answer = () => '{"executiveSummary":"ok","immediateActions":{"a":"b"},"extra":1}';
r = await call("POST", "/incidents/i1/analysis");
check("incident", [r.status, r.json.details, r.json.aiModelUsed], [200, { executiveSummary: "ok", immediateActions: ["b"] }, "tiny:1b"]);
answer = () => '{"riskAssessment":"ok","patchPriority":7}';
r = await call("POST", "/vulnerabilities/v1/analysis");
check("vuln", r.json.details, { riskAssessment: "ok", patchPriority: "7" });
answer = () => '{"narrative":"n","mitigations":null}';
r = await call("POST", "/mitre/technique/T1/analysis", {});
check("mitre", r.json.details, { narrative: "n", mitigations: [] });
answer = () => "<think>a</think>Hello COMPUTER_1";
r = await call("POST", "/ai/chat", { message: "web-01?" });
check("chat", [r.status, r.json.content], [200, "Hello web-01"]);
check("chat model", sql("select ai_model_used from ai_messages where role='assistant'"), "tiny:1b");
answer = () =>
  JSON.stringify({
    recommendations: [
      { ruleId: 10, ruleName: "other", action: "suppress", priority: "huge", reason: ["r"], suggestedChange: "s", metrics: { totalAlerts: 999 } },
      { ruleId: "77", action: "keep" },
      { ruleId: "10", action: "delete" },
    ],
  });
r = await call("POST", "/rule-tuning/run", {});
check(
  "tuning",
  [
    r.json.recommendations.length,
    r.json.recommendations[0].ruleName,
    r.json.recommendations[0].priority,
    r.json.recommendations[0].metrics.totalAlerts,
    r.json.aiModelUsed,
  ],
  [1, "Rule ten", "low", 3, "tiny:1b"],
);
answer = () => '{"recommendations":[]}';
r = await call("POST", "/rule-tuning/run", {});
check("tuning fallback", [r.json.recommendations.length, r.json.aiModelUsed], [1, null]);
for (const [c, w] of [
  [404, "does not have the model tiny:1b"],
  [401, "check AI_API_KEY"],
  [429, "The limit of the AI server"],
  [500, "could not answer this"],
]) {
  code = c;
  r = await call("POST", A);
  check("error " + c, [r.status, r.json.error.includes(w)], [502, true]);
}
const st = (e) => {
  try {
    execFileSync("node", [serverFile], {
      env: { ...process.env, DATABASE_URL: databaseUrl, PORT: "3128", NODE_ENV: "production", CLERK_SECRET_KEY: "sk_test_x", ...e },
      timeout: 4000,
      stdio: "pipe",
    });
    return "";
  } catch (x) {
    return String(x.stderr) + x.stdout;
  }
};
check("no model stops", st({ AI_BASE_URL: "http://x/v1", AI_MODEL: "" }).includes("AI_MODEL must name"), true);
check("bad address stops", st({ AI_BASE_URL: "localhost:11434", AI_MODEL: "m" }).includes("must be an address"), true);

check("errors", countLoggedErrors(), allowed);

finish();
