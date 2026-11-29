import { appendFile, mkdir } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { database } from "../../shared/db.js";
import { auditDirectory } from "./audit-retention.js";

export async function createAudit({ db = database(), path = auditDirectory(), maxQueued = 4096, logger = console } = {}) {
  const pending = new Map();
  if (db) {
    try {
      await db.match.updateMany({ where: { status: "RUNNING" }, data: { status: "SERVER_INTERRUPTED", endedAt: new Date() } });
    } catch (error) {
      logger.error("Database recovery failed. Check DATABASE_URL and migrations.", error.code ?? error.name);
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
        if (data.stats.length) {
          const accounts = data.stats.map(({ account }) => account);
          // Keep unrelated results when an account was deleted during play. A
          // row lock makes deletion wait for inserts it needs to cascade.
          const present = await tx.$queryRaw`SELECT id FROM "User" WHERE id IN (${Prisma.join(accounts)}) ORDER BY id FOR KEY SHARE`;
          const existing = new Set(present.map(({ id }) => id));
          const results = data.stats.filter(({ account }) => existing.has(account))
            .map(({ account, result }) => ({ matchId: data.id, userId: account, result }));
          if (results.length) await tx.playerResult.createMany({ data: results, skipDuplicates: true });
        }
      });
    }
  }

  let queued = 0;
  const dropped = { overflow: 0, persistence: 0 };
  const degraded = new Set();
  const status = () => ({ queued, dropped: { ...dropped }, degraded: [...degraded] });
  function health(reason, failed) {
    if (failed) {
      dropped[reason]++;
      if (degraded.has(reason)) return;
      degraded.add(reason);
      logger.warn("Audit records dropped", { reason, total: dropped[reason] });
    } else if (degraded.delete(reason)) {
      logger.info("Audit recovered", { reason, total: dropped[reason] });
    }
  }
  function audit(kind, input) {
    if (queued >= maxQueued) {
      health("overflow", true);
      return;
    }
    queued++;
    const data = kind === "lobby" ? { ...input, id: randomUUID() } : input;
    const key = db ? data.matchId ?? data.roomId ?? data.id : "file";
    const tail = (pending.get(key) ?? Promise.resolve())
      .then(() => write(kind, data))
      .catch((error) => {
        if (!db) throw error;
        return write(kind, data);
      })
      .then(() => health("persistence", false), () => health("persistence", true))
      .finally(() => {
        queued--;
        if (queued <= Math.floor(maxQueued / 2)) health("overflow", false);
        if (pending.get(key) === tail) pending.delete(key);
      });
    pending.set(key, tail);
  }

  return { audit, status, flush: () => Promise.all([...pending.values()]) };
}
