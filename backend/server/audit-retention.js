import { readdir, unlink } from "node:fs/promises";
import { join, resolve } from "node:path";
import { projectRoot } from "../../shared/environment.js";

const DAY = 86_400_000;
const BATCH = 500;
export const auditDirectory = () => resolve(projectRoot, process.env.LOCAL_AUDIT_DIR || ".local-data");

export function retentionCutoff(days, now = Date.now()) {
  if (!Number.isInteger(days) || days < 1 || days > 3650) throw new RangeError("AUDIT_RETENTION_DAYS must be a whole number from 1 to 3650.");
  return new Date(now - days * DAY);
}

export async function retainLocalAudit(path, cutoff, apply) {
  const files = await readdir(path, { withFileTypes: true }).catch((error) => {
    if (error.code === "ENOENT") return [];
    throw error;
  });
  const eligible = files.filter((entry) => {
    const day = entry.name.slice(0, 10);
    if (!entry.isFile() || !/^\d{4}-\d{2}-\d{2}\.jsonl$/u.test(entry.name)) return false;
    const start = Date.parse(day + "T00:00:00.000Z");
    return Number.isFinite(start) && new Date(start).toISOString().slice(0, 10) === day && start + DAY <= +cutoff;
  }).map(({ name }) => name).sort();
  let removed = 0;
  if (apply) {
    for (const name of eligible.slice(0, BATCH)) {
      await unlink(join(path, name));
      removed++;
    }
  }
  return { eligible: eligible.length, removed };
}

export async function retainDatabaseAudit(db, cutoff, apply) {
  const oldLobbies = { timestamp: { lt: cutoff } };
  const oldMatches = { endedAt: { lt: cutoff }, status: { not: "RUNNING" },
    OR: [{ meta: { not: {} } }, { rounds: { some: {} } }] };
  const [lobbies, matches, rounds] = await Promise.all([
    db.lobbyRecord.count({ where: oldLobbies }), db.match.count({ where: oldMatches }),
    db.roundRecord.count({ where: { match: oldMatches } }),
  ]);
  const eligible = { lobbies, matches, rounds };
  if (!apply) return { eligible };

  const removed = await db.$transaction(async (tx) => {
    const [lobbyIds, matchIds] = await Promise.all([
      tx.lobbyRecord.findMany({ where: oldLobbies, orderBy: [{ timestamp: "asc" }, { id: "asc" }], take: BATCH, select: { id: true } }),
      tx.match.findMany({ where: oldMatches, orderBy: [{ endedAt: "asc" }, { id: "asc" }], take: BATCH, select: { id: true } }),
    ]);
    const ids = matchIds.map(({ id }) => id);
    const lobby = await tx.lobbyRecord.deleteMany({ where: { id: { in: lobbyIds.map(({ id }) => id) }, ...oldLobbies } });
    const round = await tx.roundRecord.deleteMany({ where: { matchId: { in: ids }, match: oldMatches } });
    // Clear detailed audit data and keep normalized results, summary and timestamps for stats.
    const match = await tx.match.updateMany({ where: { id: { in: ids }, endedAt: oldMatches.endedAt, status: oldMatches.status },
      data: { meta: {} } });
    return { lobbies: lobby.count, matchesCleared: match.count, rounds: round.count };
  });
  return { eligible, removed };
}
