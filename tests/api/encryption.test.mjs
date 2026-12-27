import { spawnSync } from "node:child_process";
import { createDecipheriv, randomBytes } from "node:crypto";
import path from "node:path";
import { addAdmins, call, check, finish, readLog, root, serverEnv, serverFile, sql, startApp } from "../support/app.mjs";

const URL = "/wazuh-connections";
const SECRETS = /"\w*assword\w*":|v1:|cret-9|LegacyPlain1|New2/;
const connection = { name: "n", apiUrl: "http://localhost:1", username: "u", password: "Sëcret-9!" };
const key = randomBytes(32).toString("hex");
const start = (CREDENTIALS_ENCRYPTION_KEY) => startApp({ port: 3102, env: { CREDENTIALS_ENCRYPTION_KEY } });
const readSaved = (id) => sql(`select password_hash from wazuh_connections where id='${id}'`);

/** Written separately from the app, to be sure about the format. */
function decrypt(saved) {
  const data = Buffer.from(saved.slice(3), "base64");
  const decipher = createDecipheriv("aes-256-gcm", Buffer.from(key, "hex"), data.subarray(0, 12));
  decipher.setAuthTag(data.subarray(12, 28));
  return decipher.update(data.subarray(28), undefined, "utf8") + decipher.final("utf8");
}

addAdmins();
sql(`insert into wazuh_connections(id,organization_id,name,api_url,username,password_hash) values('old','demo-org','o','http://x','u','LegacyPlain1')`);

let app = await start("");
check("no key: cannot create", (await call("POST", URL, connection)).status, 503);
check("no key: cannot change the password", (await call("PATCH", `${URL}/old`, { password: "zz" })).status, 503);
check("no key: can rename", (await call("PATCH", `${URL}/old`, { name: "r" })).status, 200);
check("no key: nothing saved", sql("select count(*) from wazuh_connections"), "1");
await app.stop();

app = await start(key);
const legacy = readSaved("old");
check("old password gets encrypted", [legacy.startsWith("v1:"), decrypt(legacy)], [true, "LegacyPlain1"]);
const created = await call("POST", URL, connection);
const { id } = created.json;
check("created without returning the password", [created.status, SECRETS.test(created.text)], [201, false]);
check("saved encrypted", [readSaved(id).includes("cret"), decrypt(readSaved(id))], [false, connection.password]);
const second = await call("POST", URL, connection);
check("same password looks different", readSaved(second.json.id) !== readSaved(id), true);
for (const url of [URL, `${URL}/${id}`]) {
  const answer = await call("GET", url);
  check(`${url} hides the password`, [answer.status, SECRETS.test(answer.text)], [200, false]);
}
const changed = await call("PATCH", `${URL}/${id}`, { password: "New2" });
check("password changed", [changed.status, SECRETS.test(changed.text), decrypt(readSaved(id))], [200, false, "New2"]);
const before = readSaved(id);
await call("PATCH", `${URL}/${id}`, { name: "z" });
check("rename keeps the password", readSaved(id), before);
check("password is required", (await call("POST", URL, { ...connection, password: undefined })).status, 400);
check("password must be text", (await call("PATCH", `${URL}/${id}`, { password: { a: 1 } })).status, 400);
await app.stop();

app = await start(key);
check("not encrypted twice", readSaved("old"), legacy);
await app.stop();

const badKey = spawnSync("node", [serverFile], { env: { ...process.env, ...serverEnv, PORT: "3102", CREDENTIALS_ENCRYPTION_KEY: "short" }, timeout: 10_000 });
check("bad key stops the start", [badKey.status > 0, /64 hex/.test(badKey.stderr.toString())], [true, true]);
check("no passwords in the log", /LegacyPlain1|cret-9|New2/.test(readLog()), false);

const own = spawnSync("node", ["--import", "tsx", "support/run-job.ts", "credentials"], {
  cwd: path.join(root, "tests"),
  env: { ...process.env, ...serverEnv, CREDENTIALS_ENCRYPTION_KEY: key },
  timeout: 30_000,
});
check("changed text is refused", own.stdout.toString().trim() || own.stderr.toString().slice(-400), "true 2");
finish();
