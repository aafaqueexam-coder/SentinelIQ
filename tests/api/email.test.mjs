import { addAdmins, call, certificatePath, check, countLoggedErrors, finish, readLog, sql, startApp, variant, wait } from "../support/app.mjs";
import startMailServer from "../support/mail-server.mjs";

addAdmins();
sql("insert into users(id,email,role,organization_id) values('user_v','v@x','auditor','demo-org')");

const M = startMailServer(5685);
let allowed = 0;
await startApp({
  port: 3135,
  env: {
    SMTP_HOST: variant === "off" ? "" : "localhost",
    SMTP_PORT: "5685",
    SMTP_USER: "u",
    SMTP_PASSWORD: "p w",
    EMAIL_FROM: "siq@x.test",
    APP_URL: "https://siq.x.test/",
    NODE_EXTRA_CA_CERTS: certificatePath("good.crt"),
  },
});

if (variant === "off") {
  let r = await call("GET", "/email-status");
  check("off", r.json, { isSetUp: false });
  r = await call("POST", "/notification-channels", { type: "email", name: "E", recipients: ["a@x.test"] });
  check("channel refused", [r.status, /not set up/.test(r.text)], [400, true]);
  r = await call("POST", "/report-schedules", { type: "daily", recipients: ["a@x.test"] });
  check("recipients refused", r.status, 400);
  r = await call("POST", "/report-schedules", { type: "daily" });
  check("schedule without email", [r.status, r.json.hour, r.json.recipients], [201, 7, []]);
} else {
  sql("insert into users(id,email,role,organization_id) values('user_n','n@x','analyst','demo-org'),('user_m','m@x','manager','demo-org')");
  const dec = (m) => {
    const h = m.raw;
    const parts = h
      .split(/\n--/)
      .map((p) =>
        /base64/i.test(p)
          ? Buffer.from(p.split("\n\n").slice(1).join("").replace(/\s/g, ""), "base64").toString()
          : p.replace(/=\n/g, "").replace(/((?:=[0-9A-F]{2})+)/g, (x) => Buffer.from(x.replace(/=/g, ""), "hex").toString()),
      );
    return parts.join("\n");
  };
  let r = await call("GET", "/email-status", null, "user_n");
  check("on", r.json, { isSetUp: true });
  const ch = (b, u = "user_m") =>
    call("POST", "/notification-channels", { type: "email", name: "Mail", alertMinSeverity: "high", sendsIncidents: true, ...b }, u);
  for (const [n, v] of [
    ["none", []],
    ["text", "a@x.test"],
    ["no at", ["ax"]],
    ["name", ["A <a@x.test>"]],
    ["two in one", ["a@x.test,b@x.test"]],
    ["line break", ["a@x.test\r\nBcc: z@x.test"]],
    ["many", [...Array(21)].map((_, i) => `a${i}@x.test`)],
    ["number", [5]],
  ])
    check("refused " + n, (await ch({ recipients: v })).status, 400);
  check("analyst no", (await ch({ recipients: ["a@x.test"] }, "user_n")).status, 403);
  r = await ch({ recipients: ["A@x.test", "a@x.test ", "b@x.test"] });
  check("created", [r.status, r.json.recipients, r.json.hasUrl], [201, ["a@x.test", "b@x.test"], false]);
  const C = "/notification-channels/" + r.json.id,
    test = async () => (await call("POST", C + "/test", undefined, "user_m")).json;
  r = await test();
  check("test sent", [r.success, M.mails.length, M.mails[0]?.to, M.mails[0]?.from], [true, 1, ["a@x.test", "b@x.test"], "MAIL FROM:<siq@x.test>"]);
  check("login encrypted", [M.logins[0], M.plainAuth], [["u", "p w"], 0]);
  let t = dec(M.mails[0]);
  check(
    "message",
    [/https:\/\/siq\.x\.test\/dashboard/.test(t), /Auto-Submitted: auto-generated/.test(t), /text\/html/.test(t), /text\/plain/.test(t)],
    [true, true, true, true],
  );
  M.mode = "notls";
  r = await test();
  check("no encryption, no password", [r.success, /encrypted/.test(r.message), M.plainAuth], [false, true, 0]);
  M.mode = "auth";
  r = await test();
  check("wrong login", [r.success, /SMTP_USER/.test(r.message)], [false, true]);
  M.mode = "allbad";
  r = await test();
  check("all refused", [r.success, /refused the sender or all/.test(r.message)], [false, true]);
  M.mode = "down";
  r = await test();
  check("down", [r.success, /could not be reached/.test(r.message)], [false, true]);
  M.mode = "ok";
  r = await call("PATCH", C, { recipients: ["a@x.test", "bad@x.test"] }, "user_m");
  check("changed", r.json.recipients, ["a@x.test", "bad@x.test"]);
  r = await test();
  check("partly", [r.success, /refused bad@x.test/.test(r.message)], [false, true]);
  await call("PATCH", C, { recipients: ["a@x.test"] }, "user_m");
  check(
    "org B",
    [(await call("GET", "/notification-channels", null, "user_b")).json.length, (await call("POST", C + "/test", undefined, "user_b")).status],
    [0, 404],
  );
  // Schedules
  const S = (b, u = "user_m") => call("POST", "/report-schedules", b, u);
  check(
    "analyst cannot schedule",
    [(await S({ type: "daily" }, "user_n")).status, (await call("GET", "/report-schedules", null, "user_n")).status],
    [403, 403],
  );
  for (const b of [
    { type: "yearly" },
    { type: "daily", hour: 24 },
    { type: "daily", hour: "7" },
    { type: "daily", timeZone: "Mars/X" },
    { type: "daily", enabled: 1 },
    { type: "daily", recipients: ["x"] },
    {},
  ])
    check("refused " + JSON.stringify(b), (await S(b)).status, 400);
  const zone = "Asia/Kolkata";
  const sch = {};
  for (const type of ["daily", "weekly", "monthly"]) {
    r = await S({ type, hour: 6, timeZone: zone, recipients: ["boss@x.test"] });
    check("made " + type, r.status, 201);
    sch[type] = r.json;
    const l = new Date(new Date(r.json.nextRunAt).getTime() + 5.5 * 36e5);
    check(
      "time " + type,
      [l.getUTCHours(), l.getUTCMinutes(), type === "weekly" ? l.getUTCDay() : type === "monthly" ? l.getUTCDate() : 0, l.getTime() - 5.5 * 36e5 > Date.now()],
      [6, 0, type === "daily" ? 0 : 1, true],
    );
  }
  check(
    "org B schedules",
    [
      (await call("GET", "/report-schedules", null, "user_b")).json.length,
      (await call("PATCH", "/report-schedules/" + sch.daily.id, { hour: 1 }, "user_b")).status,
    ],
    [0, 404],
  );
  r = await call("PATCH", "/report-schedules/" + sch.monthly.id, { enabled: false }, "user_m");
  check("off", r.json.enabled, false);
  // Everything due at once: an alert email, a daily report, and one that is turned off
  sql(
    "insert into wazuh_connections(id,organization_id,name,api_url,username,password_hash,last_sync_at) values('c','demo-org','n','http://127.0.0.1:1','u','x',now())",
  );
  M.mails.length = 0;
  sql(
    "insert into alerts(id,organization_id,connection_id,rule_id,rule_name,description,agent_id,agent_name,severity,timestamp) values('al','demo-org','c','1','r','<b>Bad</b> & login','a','web-01','critical',now())",
  );
  const inc = await call("POST", "/incidents", { title: "<script>x</script> Case", priority: "high", description: "d" });
  check("incident", inc.status, 201);
  sql("update report_schedules set next_run_at=now()-interval '1 minute'");
  M.mode = "allbad";
  const until = async (f, ms = 66000) => {
    const e = Date.now() + ms;
    while (Date.now() < e && !f()) await wait(500);
    return f();
  };
  check("first try fails", await until(() => sql(`select count(*) from report_schedules where last_error is not null`) === "2"), true);
  r = (await call("GET", "/report-schedules", null, "user_m")).json;
  const d = r.find((x) => x.type === "daily");
  check("kept for later", [d.isUnsent, /refused/.test(d.lastError), new Date(d.nextRunAt) > new Date(), !!d.lastRunAt], [true, true, true, true]);
  check("disabled did not run", r.find((x) => x.type === "monthly").lastRunAt, null);
  check(
    "notification failed first",
    await until(() => sql(`select last_error is not null and next_attempt_at>now()+interval '5 minutes' from notification_channels`) === "t", 20000),
    true,
  );
  M.mode = "ok";
  sql("update report_schedules set next_attempt_at=now()-interval '1 second'");
  sql("update notification_channels set next_attempt_at=null");
  check("sent later", await until(() => M.mails.filter((m) => m.to[0] === "boss@x.test").length === 2), true);
  await wait(1500);
  const rep = M.mails.filter((m) => m.to[0] === "boss@x.test").map(dec);
  const y = new Date(Date.now() + 5.5 * 36e5 - 864e5).toISOString().slice(0, 10);
  check("one report each", sql("select string_agg(type,',' order by type) from reports"), "daily,weekly");
  check("period is yesterday", sql("select period from reports where type='daily'"), y);
  check(
    "link to report",
    rep.every((t) => /https:\/\/siq\.x\.test\/reports\/[0-9a-f-]{36}/.test(t)),
    true,
  );
  r = (await call("GET", "/report-schedules", null, "user_m")).json;
  check(
    "clean again",
    r.filter((x) => x.enabled).map((x) => [x.isUnsent, x.lastError]),
    [
      [false, null],
      [false, null],
    ],
  );
  const note = M.mails.filter((m) => m.to[0] === "a@x.test").map(dec);
  check("alert email", [note.length, /Case/.test(note[0] || ""), /<b>Bad|<script>x/.test((note[0] || "").split("<!DOCTYPE")[1] || "")], [1, true, false]);
  check("activity log", +sql("select count(*) from audit_log where message like '%created the daily report%'"), 1);
  check("password not in log", /p w"|"pass/.test(readLog()), false);
  check(
    "deleted",
    [
      (await call("DELETE", "/report-schedules/" + sch.daily.id, undefined, "user_m")).status,
      (await call("GET", "/report-schedules", null, "user_m")).json.length,
    ],
    [204, 2],
  );
}
allowed = 0;

check("errors", countLoggedErrors(), allowed);

finish();
