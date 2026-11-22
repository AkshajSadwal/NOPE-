import { appendFile, mkdir } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { database } from "../../shared/db.js";
import { projectRoot } from "../../shared/environment.js";

export async function createAudit() {
  const db = database();
  const pending = new Map();
  const path = resolve(projectRoot, process.env.LOCAL_AUDIT_DIR || ".local-data");
  if (db) {
    try {
      await db.match.updateMany({ where: { status: "RUNNING" }, data: { status: "SERVER_INTERRUPTED", endedAt: new Date() } });
    } catch (error) {
      console.error("Database recovery failed. Check DATABASE_URL and migrations.", error.code ?? error.name);
    }
  } else {
    await mkdir(path, { recursive: true, mode: 0o700 });
  }

  async function write(kind, data) {
    if (!db) {
      const day = new Date().toISOString().slice(0, 10);
      const payload = kind === "match:end" ? { id: data.id, ended: data.ended, result: data.result, forcedEvent: data.forcedEvent } : data;
      return appendFile(path + "/" + day + ".jsonl", JSON.stringify({ kind, data: payload }) + "\n", { mode: 0o600 });
    }
    if (kind === "lobby") {
      return db.lobbyRecord.upsert({ where: { id: data.id }, update: {},
        create: { id: data.id, roomId: data.roomId, timestamp: new Date(data.at), data } });
    }
    if (kind === "match:start") {
      return db.match.upsert({ where: { id: data.id }, update: {},
        create: { id: data.id, status: "RUNNING", startedAt: new Date(data.started), meta: data } });
    }
    if (kind === "round") {
      const { matchId, number } = data;
      return db.roundRecord.upsert({ where: { matchId_number: { matchId, number } },
        create: { matchId, number, data }, update: {} });
    }
    if (kind === "match:end") {
      return db.$transaction(async (tx) => {
        const match = await tx.match.findUnique({ where: { id: data.id } });
        if (match?.status !== "RUNNING") return;
        await tx.match.update({ where: { id: data.id }, data: {
          status: data.result.kind, endedAt: new Date(data.ended),
          meta: { ...match.meta, result: data.result, forcedEvent: data.forcedEvent },
        } });
        if (data.stats.length) await tx.playerResult.createMany({
          data: data.stats.map(({ account, result }) => ({ matchId: data.id, userId: account, result })),
          skipDuplicates: true,
        });
      });
    }
  }

  let queued = 0;
  function audit(kind, input) {
    if (queued >= 4096) {
      if (queued === 4096) {
        console.error("Audit queue is full. Some records may be missing.");
        queued++; // one sentinel above the limit until the queue drains
        setTimeout(() => { queued--; }, 1000).unref();
      }
      return;
    }
    queued++;
    const data = kind === "lobby" ? { ...input, id: randomUUID() } : input;
    const key = db ? data.matchId ?? data.roomId ?? data.id : "file";
    const tail = (pending.get(key) ?? Promise.resolve())
      .then(() => write(kind, data))
      .catch(async (error) => {
        if (db) await write(kind, data).catch((retry) => {
          console.error("Audit write failed", kind, key, retry.code ?? retry.name);
        });
        else console.error("Audit write failed", kind, error.code ?? error.name);
      }).finally(() => {
        queued--;
        if (pending.get(key) === tail) pending.delete(key);
      });
    pending.set(key, tail);
  }

  return { audit, flush: () => Promise.all([...pending.values()]) };
}
