/** Opens the built website in Chromium, on a phone and on a computer. */
import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { chromium } from "playwright";
import { check, countLoggedErrors, createToken, finish, root, sql, startApp, wait } from "../support/app.mjs";

const SITE = "http://localhost:5191";
const LONG = "a-very-long-computer-name-that-does-not-fit.example.internal";
const PAGES = [
  "/dashboard", "/alerts", "/alerts/a1", "/incidents", "/incidents?id=i1", "/vulnerabilities", "/agents", "/mitre", "/compliance", "/reports", "/reports/r1",
  "/ai-assistant", "/rule-tuning", "/activity-log", "/settings/team", "/settings/connections", "/settings/notifications", "/settings/data", "/settings/organization",
];

// The person is a platform admin, who sees every button
sql(`
  insert into users(id,email,role,organization_id) values('user_a','anna.with.a.long.name@example.test','admin','demo-org');
  insert into wazuh_connections(id,organization_id,name,api_url,username,password_hash) values('c','demo-org','Main office','https://wazuh.example.internal:55000','u','x');
  insert into wazuh_agents(id,organization_id,connection_id,name,ip,os,status) values('g1','demo-org','c','${LONG}','10.0.0.1','Ubuntu 24.04','active');
  insert into incidents(id,organization_id,title,description) values('i1','demo-org','Odd logins on ${LONG}','First look');
  insert into alerts(id,organization_id,connection_id,rule_id,rule_name,description,severity,agent_id,agent_name,source_ip,mitre_technique_id,mitre_technique,mitre_tactic,incident_id)
    select 'a' || n,'demo-org','c','5710','sshd: Attempt to login using a non-existent user','d',(array['critical','high','medium','low'])[1 + n % 4],'g1','${LONG}','203.0.113.7',
      'T11' || n % 9,'Technique ' || n % 9,'Tactic ' || n % 7,'i1' from generate_series(1,40) n;
  insert into vulnerabilities(id,organization_id,connection_id,cve_id,title,agent_id,agent_name,package_name,package_version,severity,cvss_score)
    values('v1','demo-org','c','CVE-2026-12345','t','g1','${LONG}','a-package-with-a-long-name','1.2.3-4ubuntu5.6','critical',9.8);
  insert into audit_log(id,organization_id,user_name,user_email,category,message) values('l1','demo-org','Anna','a@x.test','people','invited ${LONG}@example.test as analyst');`);

const api = await startApp({ port: 3103, env: { PLATFORM_ADMIN_EMAILS: "anna.with.a.long.name@example.test" } });
const folder = mkdtempSync(path.join(tmpdir(), "sentineliq-website-"));
const website = path.join(root, "artifacts/soc-platform");
const vite = [path.join(website, "node_modules/vite/bin/vite.js"), "--config", path.join(import.meta.dirname, "vite.config.mjs")];
const viteOptions = { cwd: website, env: { ...process.env, VITE_CLERK_PUBLISHABLE_KEY: "pk_test_x", TEST_WEBSITE: folder }, stdio: "ignore" };
execFileSync("node", [vite[0], "build", ...vite.slice(1)], viteOptions);
const server = spawn("node", [vite[0], "preview", ...vite.slice(1)], viteOptions);
process.on("exit", () => { server.kill(); rmSync(folder, { recursive: true, force: true }); });
for (let attempt = 0; !(await fetch(SITE).then((response) => response.ok, () => false)); attempt++) {
  if (attempt > 100) throw new Error("The website did not start");
  await wait(200);
}

const browser = await chromium.launch();
async function open(options) {
  const context = await browser.newContext({ ...options, extraHTTPHeaders: { authorization: `Bearer ${createToken("user_a")}` } });
  await context.route(/fonts\.(gstatic|googleapis)/, (route) => route.fulfill({ status: 200, body: "" }));
  const page = await context.newPage();
  page.setDefaultTimeout(10_000);
  page.on("pageerror", (error) => check(`error on ${page.url()}`, error.message, null));
  return page;
}

const makeReport = async () => {
  const today = new Date().toISOString().slice(0, 10);
  const response = await fetch(`${SITE}/api/reports`, {
    method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${createToken("user_a")}` },
    body: JSON.stringify({ type: "daily", period: today, timeZone: "UTC" }),
  });
  check("report made", response.status, 201);
  sql("update reports set id = 'r1'");
};
await makeReport();

/** Every page must open, and only tables may be wider than the screen. */
async function checkPages(name, page) {
  for (const url of PAGES) {
    await page.goto(SITE + url);
    await page.getByRole("heading").first().waitFor();
    await page.waitForLoadState("networkidle");
    const problem = await page.evaluate(() => {
      const main = document.querySelector("main");
      if (document.documentElement.scrollWidth > window.innerWidth) return "page too wide";
      if (main.scrollWidth > main.clientWidth + 1) return `content too wide: ${main.scrollWidth} of ${main.clientWidth}`;
      const isInScroller = (element) => {
        for (let parent = element.parentElement; parent && parent !== main; parent = parent.parentElement) {
          if (["auto", "scroll"].includes(getComputedStyle(parent).overflowX)) return parent.clientWidth > 200;
        }
        return false;
      };
      const cut = [...main.querySelectorAll("button, a, h1, h2, input, [role=combobox]")]
        .find((element) => element.getBoundingClientRect().right > window.innerWidth + 1 && !isInScroller(element));
      return cut ? `cut off: ${cut.textContent || cut.outerHTML.slice(0, 80)}` : null;
    });
    check(`${url} on a ${name}`, problem, null);
    if (process.env.TEST_SCREENSHOTS) await page.screenshot({ path: path.join(process.env.TEST_SCREENSHOTS, `${name}${url.replace(/[/?=]/g, "-")}.png`) });
  }
}

const phone = await open({ viewport: { width: 375, height: 700 }, hasTouch: true, isMobile: true });
const tablet = await open({ viewport: { width: 800, height: 1100 } });
const computer = await open({ viewport: { width: 1300, height: 900 } });
await Promise.all([checkPages("phone", phone), checkPages("tablet", tablet), checkPages("computer", computer)]);

// Phone: the menu opens over the page, and closes after choosing a page
await phone.goto(`${SITE}/dashboard`);
const menu = phone.getByRole("dialog", { name: "Menu" });
await phone.getByRole("button", { name: "Open menu" }).tap();
await menu.getByRole("link", { name: "Settings" }).waitFor();
await menu.getByRole("link", { name: "Incidents" }).tap();
await phone.waitForURL("**/incidents");
await menu.waitFor({ state: "hidden" });
// One thing at a time: the list, or one incident
const list = phone.getByRole("heading", { name: "Incidents", exact: true });
await phone.getByText(/Odd logins/).tap();
await phone.getByText("Incident Detail").waitFor();
check("list hidden behind the incident", await list.isVisible(), false);
await phone.getByRole("button", { name: "Close details" }).tap();
await list.waitFor();
await phone.goto(`${SITE}/vulnerabilities`);
await phone.getByText("CVE-2026-12345").first().tap();
await phone.getByRole("button", { name: "Add note" }).waitFor();
await phone.getByRole("button", { name: "Close details" }).tap();
await phone.getByRole("heading", { name: "Vulnerabilities", exact: true }).waitFor();

// Computer: the side menu is always there, and the list stays next to the incident
await computer.goto(`${SITE}/incidents?id=i1`);
await computer.getByText("Incident Detail").waitFor();
check("side by side", [
  await computer.getByRole("heading", { name: "Incidents", exact: true }).isVisible(), await computer.getByRole("navigation", { name: "Pages" }).isVisible(),
  await computer.getByRole("button", { name: "Open menu" }).isVisible(),
], [true, true, false]);
await computer.getByRole("button", { name: "Edit title and description" }).click();
let dialog = computer.getByRole("dialog");
await dialog.getByLabel("Title").fill("Stolen password");
await dialog.getByRole("button", { name: "Save" }).click();
await computer.getByRole("heading", { name: "Stolen password" }).waitFor();
await computer.getByText(/edited the title/).waitFor();

// Deleting old data needs a confirmation
await computer.goto(`${SITE}/settings/data`);
const choose = async (label, option) => {
  await computer.getByRole("combobox", { name: label }).click();
  await computer.getByRole("option", { name: option, exact: true }).click();
};
await computer.getByRole("combobox", { name: "Keep activity log entries for" }).click();
check("log is kept for at least a year", await computer.getByRole("option").allInnerTexts(), ["Forever", "1 year", "2 years", "5 years"]);
await computer.keyboard.press("Escape");
await choose("Keep resolved incidents for", "180 days");
await computer.getByText("0 would be deleted today.").waitFor();
await computer.getByRole("button", { name: "Save for resolved incidents" }).click();
dialog = computer.getByRole("alertdialog");
await dialog.getByText("Delete resolved incidents older than 180 days?").waitFor();
await dialog.getByRole("button", { name: "Cancel" }).click();
check("cancelled", sql("select count(*) from data_retention"), "0");
await computer.getByRole("button", { name: "Save for resolved incidents" }).click();
await dialog.getByRole("button", { name: "Turn on deletion" }).click();
await computer.getByText(/Resolved incidents older than 180 days are deleted once a day/).waitFor();
check("saved", sql("select kind || ' ' || days from data_retention"), "incidents 180");
await choose("Keep resolved incidents for", "Forever");
await computer.getByRole("button", { name: "Save for resolved incidents" }).click();
await computer.getByText("Automatic deletion is off", { exact: true }).first().waitFor();
await choose("Keep alerts for", "30 days");
await computer.getByText(/0 alerts would be deleted today/).waitFor();
await computer.getByRole("button", { name: "Save for alerts" }).click();
await dialog.getByRole("button", { name: "Turn on deletion" }).click();
await computer.getByText(/Alerts older than 30 days are deleted once a day/).waitFor();
check("turned off and on", sql("select (select days is null from data_retention), (select alert_days from alert_retention)"), "t|30");

// A new organization is empty until someone is invited
await computer.goto(`${SITE}/settings/organization`);
await computer.getByRole("button", { name: "Add organization" }).click();
dialog = computer.getByRole("dialog");
await dialog.getByLabel("Name").fill("Acme");
await dialog.getByRole("button", { name: "Save" }).click();
await computer.getByRole("button", { name: "Open Acme" }).click();
await computer.getByLabel("Email", { exact: true }).fill("boss@acme.test");
await computer.getByRole("button", { name: "Invite", exact: true }).click();
await computer.getByRole("cell", { name: "boss@acme.test", exact: true }).waitFor();
await computer.goto(`${SITE}/incidents`);
await computer.getByText("No incidents found").waitFor();
await computer.getByRole("combobox", { name: "Organization" }).click();
await computer.getByRole("option", { name: "Default organization" }).click();
await computer.waitForURL("**/dashboard");
await computer.goto(`${SITE}/incidents`);
await computer.getByText("Stolen password").first().waitFor();

check("errors on the server", countLoggedErrors(), 0);
await browser.close();
await api.stop();
finish();
