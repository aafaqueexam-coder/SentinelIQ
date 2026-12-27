import http from "node:http";
import { addAdmins, call, check, finish, readLog, sql, startApp, variant } from "../support/app.mjs";

addAdmins();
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
      r.end(
        JSON.stringify({
          id: "x",
          object: "chat.completion",
          choices: [{ index: 0, message: { role: "assistant", content: JSON.stringify(aiReply) }, finish_reason: "stop" }],
        }),
      );
    });
  })
  .listen(5631);
sql("insert into users(id,email,role,organization_id) values('user_v','v@x','auditor','demo-org')");

await startApp({ port: 3107, env: { ...(variant === "ai" && { OPENAI_API_KEY: "k", OPENAI_BASE_URL: "http://127.0.0.1:5631/v1" }) } });

const al = (id, org = "demo-org") =>
  sql(
    `insert into alerts(id,organization_id,connection_id,rule_id,rule_name,description,agent_id,agent_name) values('${id}','${org}','c','1','r','d','c:1','web')`,
  );
["demo-org:a1", "demo-org:a2", "demo-org:a3"].forEach((x) => al(x));
al("orgB:b1", "orgB");
const U = (x) => "/alerts/" + encodeURIComponent("demo-org:" + x),
  cnt = (id) => sql(`select alert_count from incidents where id='${id}'`);
let r = await call("POST", "/incidents", { title: "I1", priority: "high", alertIds: ["demo-org:a1", "demo-org:a2", "orgB:b1", "nope"] });
check("create with alerts", [r.status, r.json.alertCount], [201, 2]);
const i1 = r.json.id;
check("B alert untouched", sql("select coalesce(incident_id,'none') from alerts where id='orgB:b1'"), "none");
r = await call("GET", "/alerts?incidentId=" + i1);
check("filter", r.json.items.map((x) => x.id).sort(), ["demo-org:a1", "demo-org:a2"]);
check("B filter", (await call("GET", "/alerts?incidentId=" + i1, null, "user_b")).json.total, 0);
r = await call("POST", "/incidents", { title: "I2", priority: "low", alertIds: ["demo-org:a2"] });
const i2 = r.json.id;
check("moved", [r.json.alertCount, cnt(i1), cnt(i2)], [1, "1", "1"]);
check("bad ids", (await call("POST", "/incidents", { title: "x", priority: "low", alertIds: "demo-org:a1" })).status, 400);
check("none created", sql("select count(*) from incidents"), "2");
check("no alerts", (await call("POST", "/incidents", { title: "I3", priority: "low" })).json.alertCount, 0);
r = await call("PATCH", U("a3"), { incidentId: i1 });
check("assign", [r.status, r.json.incidentId, cnt(i1)], [200, i1, "2"]);
await call("PATCH", U("a3"), { incidentId: i1 });
check("assign twice", cnt(i1), "2");
r = await call("PATCH", U("a3"), { incidentId: null });
check("remove", [r.json.incidentId, cnt(i1)], [null, "1"]);
await Promise.all(["a1", "a2", "a3"].map((x) => call("PATCH", U(x), { incidentId: i2 })));
check("parallel", [cnt(i1), cnt(i2)], ["0", "3"]);
await Promise.all([...Array(8)].map((_, k) => call("PATCH", U(k % 2 ? "a1" : "a2"), { incidentId: k % 3 ? i1 : i2 })));
check(
  "swaps consistent",
  [cnt(i1), cnt(i2)],
  [i1, i2].map((i) => sql(`select count(*) from alerts where incident_id='${i}'`)),
);
for (const b of [{ status: "bogus" }, { status: null }, { falsePositive: "yes" }, { incidentId: "nope" }, { incidentId: { a: 1 } }])
  check("reject " + JSON.stringify(b), (await call("PATCH", U("a1"), b)).status, 400);
r = await call("PATCH", U("a1"), { status: "resolved", falsePositive: true });
check("fp", [r.json.status, r.json.falsePositive], ["resolved", true]);
r = await call("PATCH", U("a1"), { status: "new", falsePositive: false });
check("reopen", [r.json.status, r.json.falsePositive], ["new", false]);
check(
  "B cannot",
  [
    (await call("PATCH", U("a1"), { status: "resolved" }, "user_b")).status,
    (await call("PATCH", U("a1"), { incidentId: null }, "user_b")).status,
    sql("select status from alerts where id='demo-org:a1'"),
  ],
  [404, 404, "new"],
);
check("missing", (await call("PATCH", U("zz"), { status: "new" })).status, 404);
check(
  "auditor",
  [
    (await call("GET", U("a1"), null, "user_v")).status,
    (await call("PATCH", U("a1"), { status: "resolved" }, "user_v")).status,
    (await call("POST", U("a1") + "/analysis", null, "user_v")).status,
  ],
  [200, 403, 403],
);
check("no analysis", (await call("GET", U("a1") + "/analysis")).status, 404);
r = await call("POST", U("a1") + "/analysis");
const ai = variant === "ai";
check("analysis", [r.status, r.json.aiModelUsed, +r.json.confidenceScore.toFixed(2)], ai ? [200, "gpt-4o-mini", 0.8] : [200, null, 0]);
check("analysis get", (await call("GET", U("a1") + "/analysis")).json.aiModelUsed, ai ? "gpt-4o-mini" : null);
const log = readLog();
check("errors", (log.match(/"level":50/g) || []).length, 0);

finish();
