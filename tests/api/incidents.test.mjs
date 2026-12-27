import { addAdmins, call, check, countLoggedErrors, finish, sql, startApp } from "../support/app.mjs";

addAdmins();
sql("insert into users(id,email,role,organization_id) values('user_v','v@x','auditor','demo-org')");

await startApp({ port: 3108 });

sql(
  "insert into users(id,email,name,role,organization_id) values('user_n','n@x','Nia','analyst','demo-org'),('11111111-uuid','inv@x',null,'analyst','demo-org')",
);
let r = await call("POST", "/incidents", { title: "T", priority: "high" });
check("create", [r.status, r.json.status, r.json.assigneeId], [201, "open", null]);
const id = r.json.id,
  I = "/incidents/" + id,
  tl = async () => (await call("GET", I + "/timeline")).json.map((e) => [e.type, e.authorName, e.message]);
check("created entry", await tl(), [["change", "a@x", "created the incident"]]);
r = await call("PATCH", I, { status: "resolved" }, "user_n");
check("resolve", [r.json.status, !!r.json.resolvedAt], ["resolved", true]);
const at = r.json.resolvedAt;
r = await call("PATCH", I, { status: "resolved" });
check("same again keeps date", r.json.resolvedAt, at);
r = await call("PATCH", I, { status: "investigating", priority: "low" });
check("reopen clears date", [r.json.status, r.json.resolvedAt, r.json.priority], ["investigating", null, "low"]);
r = await call("PATCH", I, { assigneeId: "user_n" });
check("assign", [r.json.assigneeId, r.json.assigneeName], ["user_n", "Nia"]);
r = await call("PATCH", I, { assigneeId: null });
check("unassign", [r.json.assigneeId, r.json.assigneeName], [null, null]);
for (const b of [
  { status: "closed" },
  { status: null },
  { priority: "urgent" },
  { title: "  " },
  { assigneeId: "user_b" },
  { assigneeId: "user_v" },
  { assigneeId: "11111111-uuid" },
  { assigneeId: { x: 1 } },
  { assigneeId: "nope" },
])
  check("reject " + JSON.stringify(b), (await call("PATCH", I, b)).status, 400);
for (const b of [{}, { title: "x", priority: "urgent" }, { title: "x", assigneeId: "user_b" }])
  check("reject create " + JSON.stringify(b), (await call("POST", "/incidents", b)).status, 400);
check("nothing created", sql("select count(*) from incidents"), "1");
r = await call("PATCH", I, { title: "T2", description: "d" });
check("edit", [r.json.title, r.json.description], ["T2", "d"]);
check("empty patch", (await call("PATCH", I, {})).status, 200);
for (const c of ["", "   ", 5, undefined, "x".repeat(10001)]) check("bad note", (await call("POST", I + "/notes", { content: c })).status, 400);
r = await call("POST", I + "/notes", { content: " hello\nthere ", type: "change", authorName: "Boss" }, "user_n");
check("note", [r.status, r.json.content, r.json.authorName, r.json.type], [201, "hello\nthere", "Nia", "note"]);
check("history", (await tl()).slice(1), [
  ["change", "Nia", "changed the status from open to resolved"],
  ["change", "a@x", "changed the status from resolved to investigating, changed the priority from high to low"],
  ["change", "a@x", "assigned it to Nia"],
  ["change", "a@x", "removed the assignee"],
  ["change", "a@x", "edited the title, edited the description"],
  ["note", "Nia", "hello\nthere"],
]);
check(
  "B",
  [
    (await call("PATCH", I, { status: "open" }, "user_b")).status,
    (await call("POST", I + "/notes", { content: "x" }, "user_b")).status,
    (await call("GET", I + "/timeline", null, "user_b")).json,
  ],
  [404, 404, []],
);
check(
  "auditor",
  [
    (await call("PATCH", I, { status: "open" }, "user_v")).status,
    (await call("POST", I + "/notes", { content: "x" }, "user_v")).status,
    (await call("GET", I + "/timeline", null, "user_v")).status,
  ],
  [403, 403, 200],
);
await Promise.all([...Array(6)].map((_, k) => call("PATCH", I, { status: ["open", "resolved"][k % 2] })));
r = (await call("GET", I)).json;
check("parallel consistent", (r.status === "resolved") === !!r.resolvedAt, true);
check("limits", (await call("GET", "/incidents?limit=-1&offset=-3")).status, 200);
check("errors", countLoggedErrors(), 0);

finish();
