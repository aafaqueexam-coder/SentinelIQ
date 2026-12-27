import { spawnSync } from "node:child_process";
import path from "node:path";
import { check, finish, root, serverEnv, sql } from "../support/app.mjs";

const addAlert = (id, org, daysAgo) =>
  sql(`insert into alerts(id,organization_id,connection_id,rule_id,rule_name,description,agent_id,agent_name,timestamp)
  values('${id}','${org}','c','1','r','d','1','a',now() - interval '${daysAgo} days')`);
addAlert("1", "demo-org", 1);
addAlert("2", "demo-org", 2);
addAlert("3", "orgB", 29);
addAlert("4", "quiet", 31);

const run = () =>
  spawnSync("node", ["--import", "tsx", "support/run-job.ts", "rule-tuning"], {
    cwd: path.join(root, "tests"),
    env: { ...process.env, ...serverEnv },
    timeout: 60_000,
  });
const read = () => sql("select organization_id, total_alerts_analyzed, triggered_by from rule_tuning_recommendations order by organization_id, job_run_at");
check("run", run().status, 0);
check("every organization with recent alerts gets its own result", read(), "demo-org|2|scheduler\norgB|1|scheduler");

// One organization whose result cannot be saved must not stop the others
sql("delete from rule_tuning_recommendations");
sql("alter table rule_tuning_recommendations add constraint broken check (organization_id <> 'demo-org')");
check("run with a problem", run().status, 0);
check("the others still get theirs", read(), "orgB|1|scheduler");
finish();
