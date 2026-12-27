import http from "node:http";
import { addAdmins, call, check, countLoggedErrors, finish, sql, startApp, variant } from "../support/app.mjs";

addAdmins();
const sent = [];
let fail = 0;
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
      if (fail) {
        r.statusCode = fail;
        return r.end(JSON.stringify({ error: { message: "secret detail " + fail } }));
      }
      const reply = answer(body);
      r.end(
        JSON.stringify({ id: "x", object: "chat.completion", choices: [{ index: 0, message: { role: "assistant", content: reply }, finish_reason: "stop" }] }),
      );
    });
  })
  .listen(5646);
sql("insert into users(id,email,role,organization_id) values('user_v','v@x','auditor','demo-org')");

await startApp({ port: 3119, env: { ...(variant !== "nokey" && { OPENAI_API_KEY: "k", OPENAI_BASE_URL: "http://127.0.0.1:5646/v1" }) } });

sql("insert into users(id,email,role,organization_id) values('user_c','c@x','admin','demo-org')");
const S = (m, id, u) => call("POST", "/ai/chat", { message: m, conversationId: id }, u),
  M = (id, u) => call("GET", `/ai/conversations/${id}/messages`, null, u),
  C = async (u) => (await call("GET", "/ai/conversations", null, u)).json;
let r;
if (variant === "nokey") {
  sql("insert into incidents(id,organization_id,title) values('i','demo-org','x'),('j','orgB','y')");
  r = await S("Which critical vulnerabilities do we have?");
  check(
    "says no AI",
    [r.status, r.json.aiModelUsed, /cannot answer questions yet/.test(r.json.content), /Active incidents: \*\*1\*\*/.test(r.json.content), sent.length],
    [200, null, true, true, 0],
  );
} else {
  answer = () => "Hi";
  for (const x of [undefined, "", "  ", 5, { a: 1 }, "x".repeat(10001)]) check("bad message", (await S(x)).status, 400);
  for (const x of ["nope", { a: 1 }, 7]) check("bad id", (await S("q", x)).status, 404);
  check("nothing saved", [sql("select count(*) from ai_messages"), sent.length], ["0", 0]);
  r = await S("  First question  ");
  const id = r.json.conversationId;
  check("answer", [r.status, r.json.role, r.json.content, r.json.aiModelUsed], [200, "assistant", "Hi", "gpt-5-mini"]);
  const sys = sent[0].messages[1].content;
  check("honest prompt", [/Never invent findings/.test(sys), /You have access to/.test(sys), sent[0].messages.at(-1).content], [true, false, "First question"]);
  await S("Second", id);
  check(
    "history once",
    sent
      .at(-1)
      .messages.slice(2)
      .map((m) => m.role + ":" + m.content),
    ["user:First question", "assistant:Hi", "user:Second"],
  );
  check(
    "order",
    (await M(id)).json.map((m) => [m.role, m.content, m.aiModelUsed]),
    [
      ["user", "First question", null],
      ["assistant", "Hi", "gpt-5-mini"],
      ["user", "Second", null],
      ["assistant", "Hi", "gpt-5-mini"],
    ],
  );
  check(
    "list",
    (await C()).map((c) => [c.title, c.messageCount]),
    [["First question", 4]],
  );
  const before = sql("select count(*) from ai_messages");
  for (const [f, re] of [
    [401, /refused the key/],
    [429, /limit of OpenAI was reached/],
    [500, /could not answer/],
    [400, /could not answer/],
  ]) {
    fail = f;
    r = await S("q " + f, f === 500 ? undefined : id);
    check("fail " + f, [r.status, re.test(r.json.error), /secret detail/.test(r.text)], [502, true, false]);
  }
  fail = 0;
  check("failures leave nothing", [sql("select count(*) from ai_messages"), (await C()).length], [before, 1]);
  answer = () => "";
  r = await S("empty", id);
  check("empty answer", [r.status, /no answer/.test(r.json.content)], [200, true]);
  answer = () => "Hi";
  r = await S("long " + "y".repeat(200));
  check("title cut", (await C())[0].title.length, 61);
  const id2 = r.json.conversationId;
  for (const u of ["user_b", "user_c"])
    check(
      "private " + u,
      [(await M(id, u)).status, (await S("x", id, u)).status, (await call("DELETE", "/ai/conversations/" + id, null, u)).status, (await C(u)).length],
      [404, 404, 404, 0],
    );
  check("auditor", [(await S("x", undefined, "user_v")).status, (await call("DELETE", "/ai/conversations/" + id, null, "user_v")).status], [403, 403]);
  answer = () => {
    sql(`delete from ai_messages where conversation_id='${id2}'`);
    sql(`delete from ai_conversations where id='${id2}'`);
    return "late";
  };
  r = await S("q", id2);
  check("deleted meanwhile", [r.status, sql(`select count(*) from ai_messages where conversation_id='${id2}'`)], [404, "0"]);
  check(
    "delete",
    [
      (await call("DELETE", "/ai/conversations/" + id)).status,
      (await M(id)).status,
      sql("select count(*) from ai_messages"),
      (await call("DELETE", "/ai/conversations/" + id)).status,
    ],
    [204, 404, "0", 404],
  );
}
check("errors", countLoggedErrors(), 0);

finish();
