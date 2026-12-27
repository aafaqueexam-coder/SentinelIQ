/** Stand-in for Slack and Teams: an HTTPS proxy that answers for their real addresses. */
import https from "node:https";
import http from "node:http";
import fs from "node:fs";
import net from "node:net";
import { certificatePath } from "./app.mjs";

export default function startWebhooks(tls, proxy) {
  const st = { got: [], asked: [], status: 200, delay: 0, headers: {} };
  https
    .createServer({ key: fs.readFileSync(certificatePath("webhooks.key")), cert: fs.readFileSync(certificatePath("webhooks.crt")) }, (q, r) => {
      let b = "";
      q.on("data", (c) => (b += c)).on("end", () =>
        setTimeout(() => {
          st.got.push({ host: q.headers.host, path: q.url, status: st.status, body: JSON.parse(b), type: q.headers["content-type"] });
          r.writeHead(st.status, st.headers);
          r.end("answer with secret");
        }, st.delay),
      );
    })
    .listen(tls);
  http
    .createServer((q, r) => {
      r.writeHead(502);
      r.end();
    })
    .on("connect", (q, s) => {
      st.asked.push(q.url);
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
    NODE_EXTRA_CA_CERTS: certificatePath("webhooks.crt"),
  };
  return st;
}
