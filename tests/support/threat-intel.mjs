/** Stand-in for AbuseIPDB and VirusTotal behind an HTTPS proxy. */
import https from "node:https";
import http from "node:http";
import fs from "node:fs";
import net from "node:net";
import { certificatePath } from "./app.mjs";

export default function startThreatIntel(tls, proxy) {
  const st = { got: [], answer: null };
  const def = (q) =>
    q.headers.host === "api.abuseipdb.com"
      ? [
          200,
          {
            data: {
              ipAddress: "x",
              abuseConfidenceScore: 97,
              totalReports: 41,
              lastReportedAt: "2026-12-20T10:00:00+00:00",
              countryCode: "NL",
              isp: "Bad Hosting",
            },
          },
        ]
      : [
          200,
          {
            data: {
              attributes: {
                last_analysis_stats: { malicious: 12, suspicious: 2, harmless: 50, undetected: 30, timeout: 0 },
                country: "NL",
                as_owner: "AS Bad",
              },
            },
          },
        ];
  https
    .createServer({ key: fs.readFileSync(certificatePath("threat-intel.key")), cert: fs.readFileSync(certificatePath("threat-intel.crt")) }, (q, r) => {
      st.got.push({ host: q.headers.host, path: q.url, key: q.headers.key || q.headers["x-apikey"], n: Object.keys(q.headers) });
      const [s, b] = (st.answer && st.answer(q)) || def(q);
      r.writeHead(s, { "content-type": "application/json" });
      r.end(typeof b === "string" ? b : JSON.stringify(b));
    })
    .listen(tls);
  http
    .createServer()
    .on("connect", (q, s) => {
      const u = net.connect(tls, "127.0.0.1", () => {
        s.write("HTTP/1.1 200 OK\r\n\r\n");
        u.pipe(s);
        s.pipe(u);
      });
      u.on("error", () => s.destroy());
      s.on("error", () => u.destroy());
    })
    .listen(proxy);
  st.env = {
    HTTPS_PROXY: "http://127.0.0.1:" + proxy,
    https_proxy: "http://127.0.0.1:" + proxy,
    HTTP_PROXY: "",
    http_proxy: "",
    NO_PROXY: "localhost,127.0.0.1",
    no_proxy: "localhost,127.0.0.1",
    NODE_USE_ENV_PROXY: "1",
    NODE_EXTRA_CA_CERTS: certificatePath("threat-intel.crt"),
  };
  return st;
}
