import fs from "node:fs";
import { addAdmins, call, certificate, check, countLoggedErrors, finish, sql, startApp } from "../support/app.mjs";
import startWazuh from "../support/wazuh.mjs";

addAdmins();
sql("insert into users(id,email,role,organization_id) values('user_v','v@x','auditor','demo-org')");

let allowed = 0;
await startApp({ port: 3133 });

const real = JSON.parse(fs.readFileSync(new URL("../support/fixtures/compliance-checks.json", import.meta.url))).data.affected_items,
  scan = JSON.parse(fs.readFileSync(new URL("../support/fixtures/compliance-scan.json", import.meta.url))).data.affected_items[0];
const W = startWazuh(5681);
W.fill(5);
W.sca = {};
sql("insert into users(id,email,role,organization_id) values('user_n','n@x','auditor','demo-org')");
const copy = (o) => JSON.parse(JSON.stringify(o));
const A = () => ({ scans: [copy(scan)], checks: { [scan.policy_id]: copy(real) } });
W.sca["001"] = A();
W.sca["003"] = A();
let r = await call("GET", "/compliance", null, "user_n");
check("empty", [r.status, r.json], [200, { computers: 0, checkedComputers: 0, oldestScanAt: null, latestScanAt: null, frameworks: [] }]);
check("login needed", (await fetch("http://localhost:3133/api/compliance")).status, 401);
r = await call("POST", "/wazuh-connections", {
  name: "W",
  apiUrl: "https://localhost:5681",
  username: "wazuh",
  password: "Pä:ss1",
  caCertificate: certificate("good"),
});
check("create", [r.status, r.text.slice(0, 99)][0], 201);
const id = r.json.id,
  C = "/wazuh-connections/" + id;
const sync = async () => (await call("POST", C + "/sync")).json,
  due = (w = "true") => sql(`update wazuh_agents set compliance_read_at=null where ${w}`),
  comp = async (u) => (await call("GET", "/compliance", null, u)).json,
  fails = async (q = "", u) => (await call("GET", "/compliance/failed-checks" + q, null, u)).json;
r = await sync();
check("sync", [r.success, r.message], [true, "5 agents updated. Configuration checks of 2 computers read."]);
r = await comp("user_n");
check("computers", [r.computers, r.checkedComputers, r.latestScanAt], [5, 2, new Date(scan.end_scan).toISOString()]);
// Expected figures are counted here on their own, straight from the real data
const norm = { "pci_dss_4.0": "pci_dss_4.0", "pci_dss_v4.0": "pci_dss_4.0" };
const inPci = (x) => x.compliance.some((k) => norm[k.key]);
const pci = real.filter(inPci),
  cnt = (l, s) => l.filter((x) => x.result === s).length;
const f = r.frameworks.find((x) => x.id === "pci_dss_4.0");
check("pci 4", f, {
  id: "pci_dss_4.0",
  checks: cnt(pci, "passed") + cnt(pci, "failed"),
  failedChecks: cnt(pci, "failed"),
  passed: 2 * cnt(pci, "passed"),
  failed: 2 * cnt(pci, "failed"),
  notApplicable: 2 * cnt(pci, "not applicable"),
  name: "PCI DSS 4.0",
});
check(
  "names",
  r.frameworks.map((x) => x.name),
  ["CIS Benchmarks", "CIS Controls 7", "CIS Controls 8", "CMMC 2.0", "HIPAA", "ISO 27001:2013", "NIST SP 800-53", "PCI DSS 3.2.1", "PCI DSS 4.0", "SOC 2"],
);
const cis = r.frameworks.find((x) => x.id === "cis");
check("cis equals scan totals", [cis.passed, cis.failed, cis.notApplicable], [2 * scan.pass, 2 * scan.fail, 2 * scan.invalid]);
const n = scan.fail;
r = await fails();
check("failed list", [r.total, r.items.length, r.items[0].failed, r.items[0].passed], [n, Math.min(25, n), 2, 0]);
r = await fails("?limit=1000&framework=pci_dss_4.0");
check("by framework", [r.total, r.items.length], [cnt(pci, "failed"), cnt(pci, "failed")]);
const p1 = await fails("?limit=25"),
  p2 = await fails("?limit=25&offset=25");
check("pages complete", new Set([...p1.items, ...p2.items].map((x) => x.id)).size, n);
check(
  "odd filters",
  [
    (await fails("?framework=x%27%22%5D")).total,
    (await fails("?limit=-1")).items.length,
    (await call("GET", "/compliance/failed-checks?framework=a&framework=b")).status,
  ],
  [0, 1, 200],
);
const src = real.find((x) => x.result === "failed");
const cid = `${id}:${scan.policy_id}:${src.id}`;
r = await call("GET", "/compliance/checks/" + encodeURIComponent(cid), null, "user_n");
check(
  "details",
  [r.status, r.json.title, r.json.remediation, r.json.rationale, r.json.failed, r.json.failedComputers],
  [200, src.title, src.remediation, src.rationale, 2, ["host-1", "host-3"]],
);
check(
  "org B",
  [
    (await comp("user_b")).frameworks.length,
    (await fails("", "user_b")).total,
    (await call("GET", "/compliance/checks/" + encodeURIComponent(cid), null, "user_b")).status,
  ],
  [0, 0, 404],
);
// Only read again when due, and checks only when the scan changed
W.calls.length = 0;
r = await sync();
check("not due", [r.message, W.calls.filter((x) => /sca/.test(x)).length], ["5 agents updated.", 0]);
due();
r = await sync();
check("unchanged scan", [W.calls.filter((x) => /checks/.test(x)).length, W.calls.filter((x) => /sca\/00[0-9]$/.test(x)).length], [0, 4]);
check(
  "never connected skipped",
  W.calls.some((x) => /sca\/002/.test(x)),
  false,
);
const N = W.sca["001"];
N.scans[0].end_scan = "2026-12-28T00:00:00+00:00";
N.scans[0].fail--;
N.scans[0].pass++;
N.checks[scan.policy_id].find((x) => x.id === src.id).result = "passed";
due();
await sync();
r = await call("GET", "/compliance/checks/" + encodeURIComponent(cid));
check("fixed on one", [r.json.failed, r.json.failedComputers], [1, ["host-3"]]);
r = (await fails("?limit=100")).items;
check("most affected first", [r[0].failed, r.at(-1).failed, r.at(-1).passed, r.at(-1).title], [2, 1, 1, src.title]);
r = await comp();
check("oldest and latest", [r.oldestScanAt, r.latestScanAt], [new Date(scan.end_scan).toISOString(), "2026-12-28T00:00:00.000Z"]);
// Policy removed in Wazuh
const other = { policy_id: "my policy/1", name: "Mine", pass: 1, fail: 1, end_scan: "bad", hash_file: "h" };
W.sca["003"] = {
  scans: [other],
  checks: {
    "my policy/1": [
      {
        id: 1,
        title: "A\0b",
        result: "failed",
        compliance: [
          { key: "gdpr_IV", value: "35.7.d,32.2" },
          { key: "tsc", value: "CC1" },
          { key: "soc_2", value: "CC2" },
          { key: "mitre", value: "T1" },
          { key: 5 },
          { key: "house_rules", value: null },
        ],
      },
      {
        id: 1,
        title: "A\0b",
        result: "failed",
        compliance: [
          { key: "gdpr_IV", value: "35.7.d,32.2" },
          { key: "tsc", value: "CC1" },
          { key: "soc_2", value: "CC2" },
          { key: "house_rules", value: null },
        ],
      },
      { id: 2, result: "weird", compliance: "x" },
      { id: 3, title: "n/a only", result: "not applicable", compliance: [{ key: "only_na", value: "1" }] },
    ],
  },
};
due();
r = await sync();
check("odd data", r.success, true);
r = (await fails("?limit=100")).items.find((x) => x.title === "Ab");
check("requirements read", r.requirements, [
  { framework: "GDPR IV", requirements: ["35.7.d", "32.2"] },
  { framework: "SOC 2", requirements: ["CC1", "CC2"] },
  { framework: "HOUSE RULES", requirements: [] },
]);
r = (await comp()).frameworks.find((x) => x.id === "only_na");
check("nothing applied", [r.checks, r.passed + r.failed, r.notApplicable], [0, 0, 1]);
check("old policy gone", sql(`select count(*) from compliance_scans where agent_id like '%:003'`), "1");
// One computer with a problem does not stop the others, and keeps what it had
W.sca["001"] = "odd";
W.sca["004"] = A();
due();
r = await sync();
check(
  "others go on",
  [r.success, (await comp()).checkedComputers, sql(`select count(*)>100 from compliance_results where agent_id like '%:001'`)],
  [true, 3, "t"],
);
W.sca["004"] = "500";
due();
r = await sync();
check("server error reported", [r.success, /Compliance: .*500/.test(r.message), (await comp()).checkedComputers], [false, true, 3]);
W.scaMode = "403";
r = await sync();
check(
  "no right",
  [r.success, r.message.includes("Compliance: This Wazuh user is not allowed to read configuration checks (sca:read)."), r.agentsSynced],
  [false, true, 5],
);
W.scaMode = null;
// Removed computer, more than one page of checks, more computers than one sync takes
W.sca = {};
W.fill(120);
const many = [...Array(1203)].map((_, i) => ({ id: i + 1, title: "T" + i, result: "failed", compliance: [{ key: "cis", value: "1" }] }));
W.sca["100"] = { scans: [{ policy_id: "big", pass: 0, fail: 1203 }], checks: { big: many } };
for (const k of ["001", "003", "004"]) W.sca[k] = undefined;
sql(`delete from compliance_results`);
sql("delete from compliance_scans");
due();
W.sca["001"] = A();
r = await sync();
check("batches", /More will follow in the next sync/.test(r.message), true);
r = await sync();
r = await sync();
check(
  "all read",
  [
    r.success,
    sql(`select count(*) from wazuh_agents where compliance_read_at is null and status<>'never_connected'`),
    (await fails("?framework=cis")).total >= 1203,
  ],
  [true, "0", true],
);
W.agents = W.agents.filter((a) => a.id !== "100");
await sync();
check(
  "removed computer",
  [
    sql(`select count(*) from compliance_results where agent_id like '%:100'`),
    sql(`select count(*) from compliance_checks where id like '%:big:%'`),
    (await comp()).checkedComputers,
  ],
  ["0", "0", 1],
);
r = await call("PATCH", C, { apiUrl: "https://127.0.0.1:5681", password: "Pä:ss1" });
check("address change reads again", [r.status, sql("select count(*) from wazuh_agents where compliance_read_at is not null")], [200, "0"]);
await call("DELETE", C);
check(
  "connection removed",
  sql("select (select count(*) from compliance_checks)+(select count(*) from compliance_results)+(select count(*) from compliance_scans)"),
  "0",
);
allowed = 0;

check("errors", countLoggedErrors(), allowed);

finish();
