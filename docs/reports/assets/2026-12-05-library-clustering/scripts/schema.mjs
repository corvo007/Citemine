import { createRequire } from "node:module";
const repo = process.argv[2];
const require = createRequire(repo + "/package.json");
const lancedb = require("@lancedb/lancedb");

const db = await lancedb.connect(repo + "/data/lancedb");
console.log("tables", await db.tableNames());
const t = await db.openTable("embeddings");
console.log("rows", await t.countRows());
console.log(String(await t.schema()));
const sample = await t.query().select(["id", "workId", "viewType", "objectId"]).limit(5).toArray();
console.log(JSON.stringify(sample, null, 1));
