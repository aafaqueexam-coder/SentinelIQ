/** Small mail server with STARTTLS and the login "u" / "p w". Keeps what it receives. */
import fs from "node:fs";
import net from "node:net";
import tls from "node:tls";
import { certificatePath } from "./app.mjs";

export default function startMailServer(port) {
  const st = { mails: [], mode: "ok", logins: [], plainAuth: 0 };
  const cred = { key: fs.readFileSync(certificatePath("good.key")), cert: fs.readFileSync(certificatePath("good.crt")) };
  const serve = (s, enc) => {
    let buf = "",
      data = false,
      m = { to: [] };
    const w = (x) => s.write(x + "\r\n");
    s.on("error", () => {});
    const line = (l) => {
      const u = l.toUpperCase();
      if (data) {
        if (l === ".") {
          data = false;
          st.mails.push(m);
          m = { to: [] };
          return w("250 ok");
        }
        m.raw = (m.raw || "") + l + "\n";
        return;
      }
      if (u.startsWith("EHLO")) return s.write("250-x\r\n" + (enc ? "250-AUTH PLAIN\r\n" : st.mode === "notls" ? "" : "250-STARTTLS\r\n") + "250 OK\r\n");
      if (u === "STARTTLS") {
        if (st.mode === "notls") return w("502 no");
        s.removeAllListeners("data");
        w("220 go");
        const t = new tls.TLSSocket(s, { isServer: true, ...cred });
        return serve(t, true);
      }
      if (u.startsWith("AUTH")) {
        if (!enc) st.plainAuth++;
        const c = Buffer.from(l.split(" ")[2], "base64").toString().split("\0").slice(1);
        st.logins.push(c);
        return w(st.mode === "auth" ? "535 bad" : "235 ok");
      }
      if (u.startsWith("MAIL")) {
        m.from = l;
        return w("250 ok");
      }
      if (u.startsWith("RCPT")) {
        const a = l.match(/<(.*?)>/)[1];
        if (st.mode === "allbad" || /^bad@/.test(a)) return w("550 no");
        m.to.push(a);
        return w("250 ok");
      }
      if (u === "DATA") {
        data = true;
        return w("354 go");
      }
      if (u === "QUIT") {
        w("221 bye");
        return s.end();
      }
      w("250 ok");
    };
    s.on("data", (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf("\r\n")) >= 0) {
        const l = buf.slice(0, i);
        buf = buf.slice(i + 2);
        line(l);
      }
    });
    if (!enc) w("220 x");
  };
  st.server = net.createServer((s) => (st.mode === "down" ? s.destroy() : serve(s, false))).listen(port);
  return st;
}
