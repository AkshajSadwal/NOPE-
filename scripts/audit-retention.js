import { database } from "../shared/db.js";
import { loadEnvironment } from "../shared/environment.js";
import { auditDirectory, retainDatabaseAudit, retainLocalAudit, retentionCutoff } from "../backend/server/audit-retention.js";

loadEnvironment();
const [sink, mode, ...extra] = process.argv.slice(2);
const apply = mode === "--apply";
if (!["local", "database"].includes(sink) || (mode && !apply) || extra.length || (apply && process.env.AUDIT_RETENTION_APPLY !== "1")) {
  console.error("Usage: npm run audit:retention -- local|database [--apply]. Applying requires AUDIT_RETENTION_APPLY=1.");
  process.exit(1);
}
let db;
try {
  const cutoff = retentionCutoff(Number(process.env.AUDIT_RETENTION_DAYS));
  if (sink === "database" && !(db = database())) throw new Error("DATABASE_URL is required for the database sink.");
  const counts = db ? await retainDatabaseAudit(db, cutoff, apply) : await retainLocalAudit(auditDirectory(), cutoff, apply);
  console.log(JSON.stringify({ sink, cutoff, mode: apply ? "applied" : "preview", ...counts }));
} catch (error) {
  console.error("Audit maintenance failed", error.code ?? error.name);
  process.exitCode = 1;
} finally {
  await db?.$disconnect();
}
