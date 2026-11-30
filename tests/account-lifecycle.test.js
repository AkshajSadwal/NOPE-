import { randomUUID } from "node:crypto";
import { mkdtemp, mkdir, rmdir, writeFile, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import argon2 from "argon2";
import { PrismaClient } from "@prisma/client";
import { afterAll, expect, it, vi } from "vitest";
import { createAudit } from "../backend/server/audit.js";
import { retainDatabaseAudit, retainLocalAudit, retentionCutoff } from "../backend/server/audit-retention.js";
import { accountAction, applyAccountAction } from "../frontend/server/account-actions.js";

const databaseUrl = process.env.NOPE_TEST_DATABASE_URL;
let db;
function testDatabase() {
  const url = new URL(databaseUrl);
  if (url.protocol !== "postgresql:" || url.hostname !== "127.0.0.1" || !url.port ||
      url.pathname !== "/nope_remediation_test" || url.username !== "nope_test" || url.search || url.hash) {
    throw new Error("Refusing a non-disposable database target");
  }
  db ??= new PrismaClient({ datasourceUrl: databaseUrl });
  return db;
}
afterAll(async () => { await db?.$disconnect(); });

const password = "synthetic-password-only";
const credentials = (id, authVersion = 0) => ({ user: { id, kind: "credentials" }, authVersion });

it.runIf(Boolean(databaseUrl))("exports only the authenticated account and changes its password exactly once", async () => {
  const db = testDatabase();
  const id = randomUUID(), peer = randomUUID();
  const passwordHash = await argon2.hash(password);
  for (const user of [id, peer]) await db.user.create({ data: { id: user, displayName: user,
    credentials: { create: { username: user, passwordHash } } } });
  const matchId = randomUUID();
  await db.match.create({ data: { id: matchId, status: "WIN", startedAt: new Date(), meta: { hidden: true },
    results: { create: [{ userId: id, result: "WIN" }, { userId: peer, result: "LOSS" }] } } });
  expect(accountAction.safeParse({ action: "export", password, id: peer }).success).toBe(false);
  expect(accountAction.safeParse({ action: "delete", password }).success).toBe(false);
  await expect(applyAccountAction(db, credentials(id), { action: "export", password: "incorrect-password" }))
    .resolves.toEqual({ error: "INVALID_ACCOUNT_PROOF" });
  const { account } = await applyAccountAction(db, credentials(id), { action: "export", password });
  expect(account).toMatchObject({ id, username: id, results: [{ matchId, result: "WIN" }] });
  expect(JSON.stringify(account)).not.toContain(peer);
  expect(JSON.stringify(account)).not.toMatch(/passwordHash|hidden/);

  const change = { action: "change-password", password, newPassword: "new-synthetic-password" };
  const updates = await Promise.all([applyAccountAction(db, credentials(id), change), applyAccountAction(db, credentials(id), change)]);
  expect(updates.filter(({ ok }) => ok)).toHaveLength(1);
  const changed = await db.user.findUnique({ where: { id }, include: { credentials: true } });
  expect(changed.authVersion).toBe(1);
  await expect(argon2.verify(changed.credentials.passwordHash, change.newPassword)).resolves.toBe(true);
  await expect(applyAccountAction(db, credentials(id), { action: "export", password: change.newPassword }))
    .resolves.toEqual({ error: "SIGN_IN_REQUIRED" });
  await expect(db.user.findUnique({ where: { id: peer }, select: { authVersion: true } })).resolves.toEqual({ authVersion: 0 });
});

it.runIf(Boolean(databaseUrl))("deletes one account and keeps peer results across existing and in-flight matches", async () => {
  const db = testDatabase();
  const id = randomUUID(), peer = randomUUID();
  for (const user of [id, peer]) await db.user.create({ data: { id: user, displayName: user,
    credentials: { create: { username: user, passwordHash: await argon2.hash(password) } } } });
  const old = randomUUID(), ongoing = randomUUID();
  const startedAt = new Date();
  await db.match.create({ data: { id: old, status: "WIN", startedAt, meta: {}, results: { create: [
    { userId: id, result: "LOSS" }, { userId: peer, result: "WIN" },
  ] } } });
  const log = await createAudit({ db });
  log.audit("match:start", { id: ongoing, started: +startedAt });
  await log.flush();
  const remove = { action: "delete", password, confirm: "DELETE" };
  await expect(applyAccountAction(db, credentials(id), { ...remove, password: "wrong-password" }))
    .resolves.toEqual({ error: "INVALID_ACCOUNT_PROOF" });
  await expect(applyAccountAction(db, credentials(id), remove)).resolves.toEqual({ ok: true });
  await expect(applyAccountAction(db, credentials(id), remove)).resolves.toEqual({ error: "SIGN_IN_REQUIRED" });
  log.audit("match:end", { id: ongoing, ended: Date.now(), result: { kind: "WIN" }, forcedEvent: null, stats: [
    { account: id, result: "LOSS" }, { account: peer, result: "WIN" },
  ] });
  await log.flush();
  await expect(db.credential.findUnique({ where: { userId: id } })).resolves.toBeNull();
  await expect(db.playerResult.count({ where: { userId: id } })).resolves.toBe(0);
  await expect(db.playerResult.count({ where: { userId: peer, matchId: { in: [old, ongoing] } } })).resolves.toBe(2);
  expect(log.status().dropped).toEqual({ overflow: 0, persistence: 0 });
});

it("requires a fresh Google account-action proof before export or deletion", async () => {
  const now = Date.UTC(2026, 10, 29, 8, 15);
  const owner = { user: { id: "google-test-account", kind: "google" }, authVersion: 0 };
  const account = { authVersion: 0, google: { verified: true } };
  const db = { user: { findUnique: vi.fn().mockResolvedValue(account), deleteMany: vi.fn().mockResolvedValue({ count: 1 }) } };
  const input = { action: "delete", confirm: "DELETE" };
  vi.stubEnv("GOOGLE_FRESH_PROOF", "");
  try {
    await expect(applyAccountAction(db, owner, input, now)).resolves.toEqual({ error: "GOOGLE_PROOF_UNAVAILABLE" });
    vi.stubEnv("GOOGLE_FRESH_PROOF", "1");
    for (const googleProofAt of [undefined, String(now / 1000), now / 1000 - 300, now / 1000 + 60]) {
      await expect(applyAccountAction(db, { ...owner, googleProofAt, googleAuthTime: now / 1000 }, input, now))
        .resolves.toEqual({ error: "GOOGLE_PROOF_REQUIRED" });
    }
    expect(db.user.deleteMany).not.toHaveBeenCalled();
    await expect(applyAccountAction(db, { ...owner, googleProofAt: now / 1000 - 30 }, input, now)).resolves.toEqual({ ok: true });
    expect(db.user.deleteMany).toHaveBeenCalledWith({ where: { id: owner.user.id, authVersion: 0 } });
  } finally { vi.unstubAllEnvs(); }
});

it.runIf(Boolean(databaseUrl))("previews and expires only old PostgreSQL audit details while preserving results", async () => {
  const db = testDatabase();
  const cutoff = new Date("2000-01-02T00:00:00Z");
  const before = new Date(+cutoff - 1), after = new Date(+cutoff + 1);
  const owner = await db.user.create({ data: { displayName: "Retention fixture" } });
  const [old, recent, running] = [randomUUID(), randomUUID(), randomUUID()];
  for (const [id, status, endedAt] of [[old, "WIN", before], [recent, "WIN", cutoff], [running, "RUNNING", null]]) {
    await db.match.create({ data: { id, status, startedAt: before, endedAt, meta: { details: true },
      rounds: { create: { number: 1, data: { example: true } } },
      results: { create: { userId: owner.id, result: "WIN" } } } });
  }
  for (const timestamp of [before, cutoff, after]) {
    await db.lobbyRecord.create({ data: { id: randomUUID(), roomId: old, timestamp, data: {} } });
  }
  const { eligible } = await retainDatabaseAudit(db, cutoff, false);
  expect(eligible).toMatchObject({ lobbies: expect.any(Number), matches: expect.any(Number), rounds: expect.any(Number) });
  expect(await db.roundRecord.count({ where: { matchId: old } })).toBe(1);
  await retainDatabaseAudit(db, cutoff, true);
  expect(await db.roundRecord.count({ where: { matchId: old } })).toBe(0);
  expect(await db.roundRecord.count({ where: { matchId: { in: [recent, running] } } })).toBe(2);
  expect(await db.playerResult.count({ where: { userId: owner.id } })).toBe(3);
  expect(await db.lobbyRecord.count({ where: { roomId: old } })).toBe(2);
  const summary = await db.match.findUnique({ where: { id: old } });
  expect(summary).toMatchObject({ status: "WIN", endedAt: before, meta: {} });
});

it("only expires complete dated JSONL files and exposes bounded queue losses and recovery without payloads", async () => {
  const path = await mkdtemp(join(tmpdir(), "nope-audit-test-"));
  const directory = join(path, "audit");
  await mkdir(directory);
  for (const name of ["2020-01-01.jsonl", "2020-01-02.jsonl", "2020-01-32.jsonl", "notes.txt"]) {
    await writeFile(join(path, name), "synthetic");
  }
  const cutoff = retentionCutoff(1, Date.parse("2020-01-03T12:00:00Z"));
  expect(await retainLocalAudit(path, cutoff, false)).toEqual({ eligible: 1, removed: 0 });
  expect(await retainLocalAudit(path, cutoff, true)).toEqual({ eligible: 1, removed: 1 });
  expect(await readdir(path)).toEqual(expect.arrayContaining(["2020-01-02.jsonl", "2020-01-32.jsonl", "notes.txt"]));

  const logger = { info: vi.fn(), warn: vi.fn() };
  const log = await createAudit({ db: null, path: directory, maxQueued: 1, logger });
  await rmdir(directory);
  log.audit("lobby", { roomId: "private-fixture", at: 0 });
  log.audit("lobby", { roomId: "private-fixture", at: 1 });
  await log.flush();
  expect(log.status()).toEqual({ queued: 0, dropped: { overflow: 1, persistence: 1 }, degraded: ["persistence"] });
  await mkdir(directory);
  log.audit("lobby", { roomId: "private-fixture", at: 2 });
  await log.flush();
  expect(log.status().degraded).toEqual([]);
  expect(logger.info).toHaveBeenCalledWith("Audit recovered", { reason: "persistence", total: 1 });
  expect(JSON.stringify(logger.warn.mock.calls)).not.toContain("private-fixture");
});
