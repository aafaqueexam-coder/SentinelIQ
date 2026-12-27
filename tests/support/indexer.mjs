/** Stand-in for the Wazuh indexer, which has the alerts and vulnerabilities. */
import https from "node:https";
import fs from "node:fs";
import { certificatePath } from "./app.mjs";

export default function startIndexer(port, cert = "good") {
  const st = { mode: "ok", alerts: [], vulns: null, vreqs: 0, vmode: "ok", bodies: [], reqs: 0, auth: [] };
  st.add = (id, ts, lvl = 7, x = {}) =>
    st.alerts.push({
      _id: id,
      _source: {
        timestamp: new Date(ts).toISOString().replace("Z", "+0000"),
        id: id,
        agent: { id: "001", name: "web", ip: "10.0.0.1" },
        ...x,
        rule: { id: "5710", level: lvl, description: "sshd: bad user", ...x.rule },
      },
    });
  https
    .createServer({ key: fs.readFileSync(certificatePath(`${cert}.key`)), cert: fs.readFileSync(certificatePath(`${cert}.crt`)) }, (q, r) => {
      let b = "";
      q.on("data", (c) => (b += c)).on("end", () => {
        st.reqs++;
        st.auth.push(q.headers.authorization);
        const send = (c, o) => {
          r.writeHead(c, { "content-type": "application/json" });
          r.end(JSON.stringify(o));
        };
        if (q.headers.authorization !== "Basic " + Buffer.from("reader:Ix:pw1").toString("base64")) {
          r.writeHead(401);
          return r.end("Unauthorized");
        }
        if (st.mode === "403") return send(403, { error: { reason: "SECRETDETAIL" } });
        if (st.mode === "html") {
          r.writeHead(200);
          return r.end("<html>");
        }
        const s = JSON.parse(b);
        st.bodies.push(s);
        if (q.method === "POST" && q.url === "/wazuh-states-vulnerabilities-*/_search") {
          st.vreqs++;
          const m = st.vmode;
          if (m === "403") return send(403, { error: "SECRETDETAIL" });
          if (m === "shards") return send(200, { timed_out: false, _shards: { total: 2, failed: 1 }, hits: { hits: [] } });
          if (m === "page2" && s.search_after) return send(503, {});
          if (!st.vulns || (m === "gone2" && s.search_after)) return send(200, { timed_out: false, _shards: { total: 0, failed: 0 }, hits: { hits: [] } });
          const K = (s.sort || []).map((o) => Object.keys(o)[0]),
            get = (o, p) => p.split(".").reduce((x, k) => (x == null ? x : x[k]), o) ?? null,
            cmp = (a, b) => {
              for (let i = 0; i < K.length; i++) {
                if (a[i] === b[i]) continue;
                if (a[i] === null) return 1;
                if (b[i] === null) return -1;
                return a[i] < b[i] ? -1 : 1;
              }
              return 0;
            };
          let h = st.vulns.map((v) => ({ _id: "x" + Math.random(), _source: v, sort: K.map((k) => get(v, k)) })).sort((a, b) => cmp(a.sort, b.sort));
          if (s.search_after) h = h.filter((x) => cmp(x.sort, s.search_after) > 0);
          return send(200, { timed_out: false, _shards: { total: 1, failed: 0 }, hits: { hits: h.slice(0, s.size) } });
        }
        if (q.method !== "POST" || q.url !== "/wazuh-alerts-*/_search") return send(404, {});
        if (st.mode === "shards") return send(200, { timed_out: false, _shards: { failed: 1 }, hits: { hits: [] } });
        if (st.mode === "timedout") return send(200, { timed_out: true, _shards: { failed: 0 }, hits: { hits: [] } });
        if (st.mode === "page2" && s.search_after) return send(503, {});
        if (!s.size) return send(200, { timed_out: false, _shards: { failed: 0 }, hits: { hits: [] } });
        const f = s.query.bool.filter,
          g = Date.parse(f[0].range.timestamp.gte),
          m = f[1].range["rule.level"].gte;
        let h = st.alerts
          .map((a) => ({ ...a, sort: [Date.parse(a._source.timestamp), a._source.id] }))
          .filter((a) => a.sort[0] >= g && a._source.rule.level >= m)
          .sort((a, b) => a.sort[0] - b.sort[0] || (a.sort[1] < b.sort[1] ? -1 : 1));
        if (s.search_after) h = h.filter((a) => a.sort[0] > s.search_after[0] || (a.sort[0] === s.search_after[0] && a.sort[1] > s.search_after[1]));
        send(200, { timed_out: false, _shards: { failed: 0 }, hits: { hits: h.slice(0, s.size) } });
      });
    })
    .listen(port);
  return st;
}
