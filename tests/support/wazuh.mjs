/** Stand-in for the Wazuh server API, after the 4.14 specification. st.mode makes it misbehave. */
import https from "node:https";
import http from "node:http";
import fs from "node:fs";
import { certificatePath } from "./app.mjs";

export default function startWazuh(port, { cert = "good", plain = false } = {}) {
  const st = { mode: "ok", agents: [], logins: 0, calls: [] };
  const mk = (i) => ({
    id: String(i).padStart(3, "0"),
    name: "host-" + i,
    status: ["active", "disconnected", "pending"][i % 3],
    ip: "10.0.0." + (i % 250),
    version: "Wazuh v4.14.0",
    os: { name: "Ubuntu", version: "22.04 LTS" },
    group: ["default", "web"],
    lastKeepAlive: "2026-12-25T10:00:00Z",
  });
  st.fill = (n) => {
    st.agents = [
      {
        id: "000",
        name: "manager",
        status: "active",
        ip: "127.0.0.1",
        version: "Wazuh v4.14.0",
        os: { name: "Ubuntu", version: "22" },
        lastKeepAlive: "9999-12-31T23:59:59Z",
      },
    ];
    for (let i = 1; i <= n; i++) st.agents.push(mk(i));
    if (n > 1) {
      st.agents[2] = { id: "002", name: "never", status: "never_connected", ip: "any" };
    }
  };
  st.fill(3);
  const h = (q, r) => {
    const u = new URL(q.url, "http://x");
    st.calls.push(q.method + " " + u.pathname);
    const send = (c, b) => {
      r.writeHead(c, { "content-type": "application/json" });
      r.end(typeof b === "string" ? b : JSON.stringify(b));
    };
    if (st.mode === "hang") return;
    if (st.mode === "html") return send(200, "<html>hi");
    if (st.mode === "500") return send(500, { title: "x", detail: "SECRETDETAIL" });
    if (st.mode === "redirect") {
      r.writeHead(302, { location: "http://127.0.0.1:1/" });
      return r.end();
    }
    if (u.pathname === "/security/user/authenticate") {
      st.logins++;
      if (q.method !== "POST" || q.headers.authorization !== "Basic " + Buffer.from("wazuh:Pä:ss1").toString("base64"))
        return send(401, { title: "Unauthorized", detail: "Invalid credentials" });
      return send(200, { data: { token: "tok" }, error: 0 });
    }
    if (q.headers.authorization !== "Bearer tok") return send(401, { title: "Unauthorized" });
    if (st.mode === "403") return send(403, { title: "Permission Denied", error: 4000 });
    const m = u.pathname.match(/^\/sca\/(\d+)(?:\/checks\/([^/]+))?$/);
    if (m && st.sca) {
      if (st.scaMode === "403") return send(403, { title: "Permission Denied", error: 4000 });
      const A = st.sca[m[1]];
      if (!A) return send(400, { title: "Bad Request", error: 2007 });
      if (A === "odd") return send(200, { data: { affected_items: "x" }, error: 0 });
      if (A === "500") return send(500, {});
      const list = m[2] ? A.checks[decodeURIComponent(m[2])] || [] : A.scans,
        l = +u.searchParams.get("limit"),
        o = +u.searchParams.get("offset");
      if (l > 500) return send(400, {});
      return send(200, { data: { affected_items: list.slice(o, o + l), total_affected_items: list.length }, error: 0 });
    }
    if (u.pathname === "/agents" && q.method === "GET") {
      const l = +u.searchParams.get("limit"),
        o = +u.searchParams.get("offset");
      if (l > 500 || u.searchParams.get("sort") !== "+id") return send(400, { title: "Bad Request" });
      if (st.mode === "partial" && o > 0) return send(200, { data: { affected_items: [], total_affected_items: st.agents.length }, error: 2 });
      if (/^shift/.test(st.mode) && o > 0) {
        st.agents.splice(1, 1);
        if (st.mode === "shiftonce") st.mode = "ok";
      }
      if (st.mode === "page2fail" && o > 0) return send(500, {});
      return send(200, {
        data: { affected_items: st.agents.slice(o, o + l), total_affected_items: st.agents.length, total_failed_items: 0, failed_items: [] },
        message: "ok",
        error: 0,
      });
    }
    send(404, { title: "Not Found" });
  };
  st.server = (
    plain
      ? http.createServer(h)
      : https.createServer({ key: fs.readFileSync(certificatePath(`${cert}.key`)), cert: fs.readFileSync(certificatePath(`${cert}.crt`)) }, h)
  ).listen(port);
  return st;
}
