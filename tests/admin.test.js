import { beforeEach, afterEach, expect, it, vi } from "vitest";
import { adminIdentity } from "../frontend/server/admin-identity.js";
import { configDefaults, loadGameConfig, saveGameConfig } from "../shared/game-config.js";

const context = vi.hoisted(() => ({ db: null, session: null }));
vi.mock("../shared/db.js", () => ({ database: () => context.db }));
vi.mock("../frontend/server/auth.js", () => ({ withSession: (handler) => (request) => handler(Object.assign(request, { auth: context.session })) }));
import { adminRoute } from "../frontend/server/admin.js";

const googleSession = { user: { id: "admin-user", kind: "google" } };
const google = { userId: "admin-user", verified: true, email: " admin@example.invalid " };

// Each client can be recreated while sharing the same test database state.
function clients() {
  let record;
  const changes = [];
  return () => {
    const db = {
      user: { findUnique: vi.fn(async () => ({ id: "admin-user", google })) },
      gameConfig: {
        findUnique: async () => structuredClone(record),
        findUniqueOrThrow: async () => structuredClone(record),
        createMany: async ({ data }) => { record ??= { ...structuredClone(data), version: 1, updatedBy: null }; },
        updateMany: async ({ where, data }) => {
          if (record.version !== where.version) return { count: 0 };
          record = { ...record, ...structuredClone(data), version: record.version + data.version.increment };
          return { count: 1 };
        },
      },
      gameConfigChange: {
        create: async ({ data }) => { changes.push(structuredClone(data)); },
        findMany: async () => [...changes].reverse(),
      },
      $transaction: async (operation) => operation(db),
    };
    return db;
  };
}

let requestTime = Date.now();
beforeEach(() => {
  vi.spyOn(Date, "now").mockReturnValue(requestTime += 60_001);
  vi.stubEnv("APP_ORIGIN", "https://nope.example");
  vi.stubEnv("ADMIN_EMAIL", "admin@example.invalid");
  context.db = clients()();
  context.session = googleSession;
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

it("fails closed when no administrator is configured", async () => {
  vi.stubEnv("ADMIN_EMAIL", "");
  expect(await adminIdentity(googleSession, context.db)).toBeNull();
  expect(context.db.user.findUnique).not.toHaveBeenCalled();
});

it.each([
  { session: googleSession, account: google, expected: "admin-user" },
  { session: googleSession, account: { ...google, email: "someone@example.org" }, expected: null },
  { session: null, account: google, expected: null },
  { session: { user: { ...googleSession.user, kind: "credentials", email: google.email, isAdmin: true } }, account: google, expected: null },
  { session: googleSession, account: { ...google, verified: false }, expected: null },
  { session: googleSession, account: { ...google, userId: "other-user" }, expected: null },
  { session: googleSession, account: null, expected: null },
])("authorizes only the verified Google database identity ($#)", async ({ session, account, expected }) => {
  context.db.user.findUnique.mockResolvedValue({ id: "admin-user", google: account });
  expect(await adminIdentity(session, context.db)).toBe(expected);
  context.db.user.findUnique.mockResolvedValue(null);
  expect(await adminIdentity(session, context.db)).toBeNull();
});

function put(payload, origin = "https://nope.example") {
  return adminRoute("save")(new Request("https://nope.example/api/admin/config", {
    method: "PUT", headers: { Host: "nope.example", Origin: origin, "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  }));
}

it("rejects unauthorized, cross-origin, oversized, and invalid admin writes", async () => {
  const values = { ...configDefaults(), version: 1 };
  context.session = { user: { id: "admin-user", kind: "credentials" } };
  expect((await put(values)).status).toBe(403);
  context.session = null;
  expect((await put({ ...values, role: "admin", email: google.email })).status).toBe(401);
  context.session = googleSession;
  expect((await put(values, "https://other.example")).status).toBe(403);
  for (const invalid of [{ answerMode: "TYPE" }, { isAdmin: true }, { enabledEventIds: [1, 1] }, { enabledEventIds: [24] },
    { enabledEventIds: [], forcedEventId: 16 }, { ordinaryEvents: false, forcedEventId: 16 }, { extra: "a".repeat(25000) },
    { rules: { ...values.rules, questWeights: [0, 0, 0, 0, 0] } },
    ...[0, -1, 1.5, "2"].map((survivalCostPerRound) => ({ rules: { ...values.rules, survivalCostPerRound } })),
    { rules: { ...values.rules, survivalCostEnabled: "true" } },
    { rules: { ...values.rules, ai: { ...values.rules.ai, highPercent: 20 } } }]) {
    expect((await put({ ...values, ...invalid })).status).toBe(400);
  }
  expect(await context.db.gameConfig.findUnique()).toBeUndefined();
});

it("defaults legacy saved survival rules, drops legacy penalties and persists new admin settings", async () => {
  const freshClient = clients();
  context.db = freshClient();
  const legacy = configDefaults();
  delete legacy.rules.survivalCostEnabled;
  delete legacy.rules.survivalCostPerRound;
  legacy.rules.quests[3].penalty = 2;
  await context.db.gameConfig.createMany({ data: legacy });
  const before = await loadGameConfig(context.db);
  expect(before.rules).toMatchObject({ survivalCostEnabled: true, survivalCostPerRound: 1 });
  expect(before.rules.quests[3]).toHaveProperty("reward", 3);
  expect(before.rules.quests[3]).not.toHaveProperty("penalty");

  const updated = configDefaults();
  updated.rules.survivalCostEnabled = false;
  updated.rules.survivalCostPerRound = 4;
  expect((await put({ ...updated, version: 1 })).status).toBe(200);
  const reader = freshClient();
  expect((await reader.gameConfig.findUnique()).rules).toMatchObject({ survivalCostEnabled: false, survivalCostPerRound: 4 });
  expect((await loadGameConfig(reader)).rules).toMatchObject({ survivalCostEnabled: false, survivalCostPerRound: 4 });
});

it("saves atomically, rejects conflicting versions, and audits reset", async () => {
  const freshClient = clients();
  context.db = freshClient();
  vi.stubEnv("ORDINARY_EVENTS", "0");
  vi.stubEnv("EPIC_EVENTS", "0");
  const first = await loadGameConfig(context.db);
  expect(first).toMatchObject({ version: 1, ordinaryEvents: false, epicEvents: false, rules: { general: { startingPoints: 3 } } });
  expect(first.enabledEventIds).toHaveLength(24);
  const values = configDefaults();
  values.rules.general.startingPoints = 5;
  const writes = await Promise.all([put({ ...values, version: 1 }), put({ ...values, version: 1 })]);
  expect(writes.map(({ status }) => status).sort()).toEqual([200, 409]);
  expect(writes[0].headers.get("cache-control")).toBe("no-store");
  vi.stubEnv("EPIC_EVENTS", "1");
  const reader = freshClient();
  expect(await loadGameConfig(reader)).toMatchObject({ version: 2, epicEvents: false, updatedBy: "admin-user", rules: { general: { startingPoints: 5 } } });
  const response = await adminRoute("reset")(new Request("https://nope.example/api/admin/reset", {
    method: "POST", headers: { Host: "nope.example", Origin: "https://nope.example", "Content-Type": "application/json" },
    body: '{"version":2}',
  }));
  expect(response.status).toBe(200);
  expect(await loadGameConfig(reader)).toMatchObject({ version: 3, epicEvents: true, rules: { general: { startingPoints: 3 } } });
  expect(await reader.gameConfigChange.findMany()).toMatchObject([
    { version: 3, previousVersion: 2, adminId: "admin-user", changes: { rules: { before: { general: { startingPoints: 5 } }, after: { general: { startingPoints: 3 } } } } },
    { version: 2, previousVersion: 1, adminId: "admin-user", changes: { rules: { before: { general: { startingPoints: 3 } }, after: { general: { startingPoints: 5 } } } } },
  ]);
  expect(await saveGameConfig(reader, 1, values, "admin-user")).toBeNull();
});

it("lists, forces, disables and restores the new events through the existing admin API", async () => {
  const response = await adminRoute("read")(new Request("https://nope.example/api/admin/config"));
  const { config, events, abilities, quests } = await response.json();
  expect(events.slice(-2)).toMatchObject([{ id: 34, title: "THE BROKER" }, { id: 37, title: "SYSTEM OFFLINE" }]);
  expect([events.length, abilities.length, quests.length]).toEqual([24, 9, 39]);
  expect(config.enabledEventIds).toEqual(events.map(({ id }) => id));
  const values = { ...configDefaults(), ordinaryEvents: true };
  expect((await put({ ...values, version: 1, enabledEventIds: [23, 37], forcedEventId: 23 })).status).toBe(200);
  expect((await put({ ...values, version: 2, enabledEventIds: [37], forcedEventId: 37 })).status).toBe(200);
  expect((await put({ ...values, version: 3, enabledEventIds: [], forcedEventId: null })).status).toBe(200);
  expect((await loadGameConfig(context.db)).enabledEventIds).toEqual([]);
  expect((await put({ ...values, version: 4 })).status).toBe(200);
  expect((await loadGameConfig(context.db)).enabledEventIds).toEqual(config.enabledEventIds);
});

it("rejects an AI minimum unavailable in the configured category catalog", async () => {
  vi.stubEnv("NUMERIC_FALLBACK", "0");
  vi.stubEnv("CATEGORY_CATALOG", "backend/data/sample.json");
  const values = { ...configDefaults(), version: 1 };
  values.rules.ai.minOptions = 80;
  expect((await put(values)).status).toBe(400);
  expect(await context.db.gameConfig.findUnique()).toBeUndefined();
});
