import { spawn } from "node:child_process";
import path from "node:path";
import { addAdmins, call, certificate, check, databaseUrl, finish, readLog, root, sql, startApp, wait } from "../support/app.mjs";
import startWazuh from "../support/wazuh.mjs";
import startIndexer from "../support/indexer.mjs";
import startWebhooks from "../support/webhooks.mjs";

addAdmins();
const W = startWazuh(5661),
  I = startIndexer(5662),
  I2 = startIndexer(5663, "other");
const HK = startWebhooks(5671, 5672);
let allowed = 0;
// The server sends messages when a new minute starts. Everything until its turn at the end must fit before that
await wait(61_000 - (Date.now() % 60_000));
const startedAt = Date.now();
await startApp({ port: 3123, env: { ...HK.env } });

const base = { name: "W", apiUrl: "https://127.0.0.1:5661", username: "wazuh", password: "Pä:ss1", caCertificate: certificate("good") },
  ix = { indexerUrl: "https://127.0.0.1:5662/", indexerUsername: "reader", indexerPassword: "Ix:pw1", indexerCaCertificate: certificate("good") };
const now = Date.now(),
  H = 36e5;
let r;
const N = "/notification-channels";
const envJ = { ...process.env, ...HK.env, DATABASE_URL: databaseUrl, CREDENTIALS_ENCRYPTION_KEY: "cd".repeat(32), NODE_ENV: "production" };
const run = (what = "notifications") =>
  new Promise((ok) => {
    const p = spawn("node", ["--import", "tsx", path.join(root, "tests/support/run-job.ts"), what], {
      cwd: path.join(root, "tests"),
      env: envJ,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let o = "";
    p.stdout.on("data", (c) => (o += c));
    p.stderr.on("data", (c) => (o += c));
    p.on("exit", (c) => {
      if (c) console.log("JOB", c, o.slice(0, 600));
      ok(o);
    });
  });
const S = "https://hooks.slack.com/services/T0/B0/Secr3t",
  T =
    "https://default1.10.environment.api.powerplatform.com:443/powerautomate/automations/direct/workflows/ab/triggers/manual/paths/invoke?api-version=1&sig=Secr3t";
sql("insert into users(id,email,role,organization_id) values('user_n1','n1@x','manager','demo-org'),('user_n2','n2@x','analyst','demo-org')");
for (const [t, u] of [
  ["slack", "http://hooks.slack.com/services/x"],
  ["slack", "https://hooks.slack.com.evil.test/services/x"],
  ["slack", "https://hooks.slack.com:8443/services/x"],
  ["slack", "https://a@hooks.slack.com/services/x"],
  ["slack", "https://hooks.slack.com/triggers/x"],
  ["slack", "http://169.254.169.254/"],
  ["slack", T],
  ["teams", S],
  ["teams", "https://environment.api.powerplatform.com/x"],
  ["teams", "https://evil.test/.logic.azure.com"],
  ["teams", "https://x.webhook.office.com/webhookb2/a"],
  ["slack", ""],
  ["slack", 5],
  ["slack", S + "x".repeat(2000)],
  ["email", S],
  [undefined, S],
])
  check("bad link " + u, (await call("POST", N, { name: "n", type: t, url: u })).status, 400);
for (const x of [{ name: "" }, { name: 5 }, { name: "x".repeat(101) }, { enabled: "yes" }, { sendsIncidents: 1 }, { alertMinSeverity: "low" }])
  check("bad " + JSON.stringify(x).slice(0, 30), (await call("POST", N, { name: "n", type: "slack", url: S, ...x })).status, 400);
check("nothing saved or called", [sql("select count(*) from notification_channels"), HK.asked.length], ["0", 0]);
check("analyst", (await call("GET", N, null, "user_n2")).status, 403);
r = await call("POST", N, { name: " Ops ", type: "slack", url: S }, "user_n1");
const c1 = r.json.id;
check(
  "created",
  [r.status, r.json],
  [
    201,
    {
      id: c1,
      name: "Ops",
      type: "slack",
      enabled: true,
      hasUrl: true,
      recipients: [],
      alertMinSeverity: "critical",
      sendsIncidents: true,
      lastSentAt: null,
      lastError: null,
      createdAt: r.json.createdAt,
    },
  ],
);
const c2 = (await call("POST", N, { name: "Team", type: "teams", url: T, alertMinSeverity: "high", sendsIncidents: false })).json.id;
const c3 = (await call("POST", N, { name: "Off", type: "slack", url: S, enabled: false })).json.id;
const c4 = (await call("POST", N, { name: "Other org", type: "slack", url: S }, "user_b")).json.id;
const c5 = (await call("POST", N, { name: "Only incidents", type: "slack", url: S + "5", alertMinSeverity: null })).json.id;
check("encrypted", sql("select bool_and(encrypted_url like 'v1:%') and bool_and(config='{}') from notification_channels"), "t");
const L1 = await call("GET", N);
check("link never shown", /Secr3t|v1:|hooks\.slack/.test(L1.text), false);
check(
  "own org only",
  L1.json.map((x) => x.name),
  ["Ops", "Team", "Off", "Only incidents"],
);
// real test message
r = await call("POST", N + `/${c1}/test`);
check(
  "test",
  [r.json.success, HK.got.length, HK.got[0].host, HK.got[0].path, HK.got[0].type],
  [true, 1, "hooks.slack.com", "/services/T0/B0/Secr3t", "application/json"],
);
HK.status = 202;
r = await call("POST", N + `/${c2}/test`);
check(
  "teams test",
  [r.json.success, /workflows\/ab.*sig=Secr3t$/.test(HK.got[1].path), HK.got[1].body.attachments[0].content.type],
  [true, true, "AdaptiveCard"],
);
for (const [st, re] of [
  [404, /no longer accepts/],
  [403, /no longer accepts/],
  [400, /refused the message \(status 400\)/],
  [429, /too many/],
  [500, /problem right now/],
]) {
  HK.status = st;
  r = await call("POST", N + `/${c1}/test`);
  check("test " + st, [r.status, r.json.success, re.test(r.json.message), /secret/i.test(r.text)], [200, false, true, false]);
}
HK.status = 307;
HK.headers = { location: "https://hooks.slack.com/services/other" };
let k = HK.got.length;
r = await call("POST", N + `/${c1}/test`);
check("no redirect", [r.json.success, HK.got.length - k], [false, 1]);
HK.headers = {};
HK.status = 200;
check("test of another org", (await call("POST", N + `/${c1}/test`, null, "user_b")).status, 404);
// alerts through a real sync
const got0 = () => {
  const g = HK.got.splice(0);
  return g;
};
got0();
r = await call("POST", "/wazuh-connections", { ...base, ...ix });
const C = "/wazuh-connections/" + r.json.id;
const ev = "<!channel> <https://evil.test|click> & *x* https://evil.test [a](https://evil.test)";
I.add("crit1", now - H, 15, { rule: { description: "Rootkit " + ev }, agent: { id: "000", name: "web-01" } });
I.add("crit2", now - 2 * H, 15);
for (let i = 0; i < 7; i++) I.add("hi" + i, now - 3 * H - i, 12);
I.add("med", now - H, 9);
I.add("old", now - 30 * H, 15);
r = await call("POST", C + "/sync");
check("sync", [r.json.success, r.json.alertsSynced], [true, 11]);
check(
  "queued",
  sql(
    `select string_agg(n||':'||q,',' order by n) from (select c.name n,count(*) q from notification_queue join notification_channels c on c.id=channel_id group by 1) x`,
  ),
  "Ops:2,Team:9",
);
r = await call("POST", "/incidents", { title: "Break-in " + ev, priority: "high" });
await Promise.all([run(), run(), run()]);
let g = got0();
const at = (p) => g.filter((x) => x.path.includes(p));
check("one message each, three servers", [g.length, at("Secr3t5").length, at("sig=").length], [3, 1, 1]);
const s1 = g.find((x) => x.path.endsWith("Secr3t") && x.host === "hooks.slack.com").body;
check(
  "slack",
  [s1.text, s1.blocks.map((b) => b.type), s1.blocks.every((b) => b.text.type === "plain_text")],
  ["SentinelIQ: 2 new critical alerts, 1 new incident", ["header", "section", "header", "section"], true],
);
check(
  "slack lines",
  [
    s1.blocks[1].text.text.includes("Critical: Rootkit <!channel>"),
    s1.blocks[1].text.text.includes("on web-01"),
    s1.blocks[3].text.text.startsWith("• High priority: Break-in"),
  ],
  [true, true, true],
);
check("no hostile text in the pop-up", /evil|channel/.test(s1.text), false);
const tb = at("sig=")[0].body.attachments[0].content.body;
check(
  "teams",
  [tb[0].text, tb.length, tb.slice(1).every((b) => b.type === "RichTextBlock"), tb[1].inlines[0].text.startsWith("Critical"), tb.at(-1).inlines[0].text],
  ["SentinelIQ: 9 new alerts: 2 critical, 7 high", 7, true, true, "And 4 more in SentinelIQ"],
);
check("only incidents", at("Secr3t5")[0].body.text, "SentinelIQ: 1 new incident");
check(
  "done",
  [
    sql("select count(*) from notification_queue"),
    sql("select count(*) from notification_channels where last_sent_at is not null and next_attempt_at is null"),
  ],
  ["0", "3"],
);
await run();
check("nothing twice", got0().length, 0);
await call("POST", C + "/sync");
check("same alerts not queued again", sql("select count(*) from notification_queue"), "0");
// failure, retry, news that was dealt with
HK.status = 404;
r = await call("POST", "/incidents", { title: "Second" });
const i2 = r.json.id;
const i3 = (await call("POST", "/incidents", { title: "Third" })).json.id;
await run();
got0();
let c = (await call("GET", N)).json[0];
check(
  "error shown",
  [
    /no longer accepts/.test(c.lastError),
    sql(`select next_attempt_at>now()+interval '9 minutes' from notification_channels where id='${c1}'`),
    sql(`select count(*) from notification_queue where channel_id='${c1}'`),
  ],
  [true, "t", "2"],
);
await run();
check("waits", got0().length, 0);
await call("PATCH", "/incidents/" + i2, { status: "resolved" });
HK.status = 200;
await call("PATCH", N + "/" + c1, { url: S + "New" });
check("error cleared", (await call("GET", N)).json[0].lastError, null);
await run();
g = got0();
check(
  "sent to the new link, without the resolved one",
  g.map((x) => [x.path.endsWith("New"), x.body.text, x.body.blocks[1].text.text]),
  [[true, "SentinelIQ: 1 new incident", "• Medium priority: Third"]],
);
sql(`update notification_channels set next_attempt_at=null`);
await run();
g = got0();
check(
  "the other channel retries",
  g.map((x) => x.path.slice(-1)),
  ["5"],
);
// off, on, removed, too old
await call("POST", "/incidents", { title: "Fourth" });
await call("PATCH", N + "/" + c1, { enabled: false });
await call("DELETE", N + "/" + c5);
check("queue emptied", sql("select count(*) from notification_queue"), "0");
await call("PATCH", N + "/" + c1, { enabled: true });
await call("POST", "/incidents", { title: "Fifth" });
sql("update notification_queue set created_at=now()-interval '25 hours'");
await run();
check("no old news", [got0().length, sql("select count(*) from notification_queue")], [0, "0"]);
check("other org", [(await call("PATCH", N + "/" + c1, { name: "h" }, "user_b")).status, (await call("GET", N, null, "user_b")).json.length], [404, 1]);
await call("DELETE", N + "/" + c1, null, "user_b");
check("still there", (await call("GET", N)).json.length, 3);
check(
  "bad change",
  [(await call("PATCH", N + "/" + c1, { url: "https://evil.test" })).status, (await call("PATCH", N + "/" + c1, { alertMinSeverity: "x" })).status],
  [400, 400],
);
await call("PATCH", N + "/" + c1, { alertMinSeverity: null, sendsIncidents: false, url: S });
check(
  "activity",
  sql("select message from audit_log where category='notifications' order by created_at desc limit 1"),
  'changed the channel "Ops": alerts from critical to none, incidents from yes to no, the link',
);
check("no link in activity", sql("select count(*) from audit_log where message like '%Secr3t%'"), "0");
// settings of earlier versions
sql(
  `insert into notification_channels(id,organization_id,name,type,config) values('l1','orgL','L','slack','{"webhookUrl":"${S}"}'),('l2','orgL','L','email','{"to":"a@x"}'),('l3','orgL','L','slack','{"webhook":"https://hooks.test/x"}')`,
);
await run("legacy");
await run("legacy");
check(
  "earlier links",
  sql("select string_agg(id||(encrypted_url is not null)||config::text,' ' order by id) from notification_channels where organization_id='orgL'"),
  'l1true{} l2false{"to": "a@x"} l3false{"webhook": "https://hooks.test/x"}',
);
// many alerts, then the scheduler itself
for (let i = 0; i < 6000; i++) I.add("many" + i, now - i * 10, 12);
r = await call("POST", C + "/sync");
check("6000", [r.json.success, sql("select count(*) from notification_queue")], [true, "6000"]);
check("ready before the next minute", Date.now() - startedAt < 58_000, true);
let t0 = Date.now();
while (Date.now() - t0 < 64000 && !HK.got.length) await wait(300);
await run();
g = got0();
check(
  "scheduler, in parts",
  g.map((x) => x.body.attachments[0].content.body[0].text),
  ["SentinelIQ: 5,000 new high alerts", "SentinelIQ: 1,000 new high alerts"],
);
check("only allowed hosts", [...new Set(HK.asked)].sort(), ["default1.10.environment.api.powerplatform.com:443", "hooks.slack.com:443"]);
const log = readLog();
check("errors and links in the log", [(log.match(/"level":50/g) || []).length, /Secr3t/.test(log)], [0, false]);

finish();
