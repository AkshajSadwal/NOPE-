import { createServer } from "node:http";
import { once } from "node:events";
import { io as connect } from "socket.io-client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { makeCatalog } from "../backend/game/categories.js";
import { defaults } from "../backend/game/settings.js";
import { realtime } from "../backend/server/realtime.js";
import { issue, limiter, trustedClientAddress } from "../shared/security.js";
import { makeClock } from "./helpers/clock.js";

let http, realtimeServer, clock, clients, versions;

beforeEach(async () => {
  vi.stubEnv("SOCKET_SECRET", "local-only-authority-tests-socket-secret");
  versions = new Map([["account-a", 0], ["account-b", 0]]);
  clients = [];
  http = createServer();
  clock = makeClock(Date.now());
  const db = { user: { findUnique: async ({ where: { id } }) => versions.has(id)
    ? { authVersion: versions.get(id), credentials: { userId: id } } : null } };
  realtimeServer = realtime(http, { clock, authorityClock: clock, db, settings: defaults,
    catalog: makeCatalog({ version: "test", categories: [] }), audit() {} });
  http.listen(0, "127.0.0.1");
  await once(http, "listening");
});

afterEach(async () => {
  clients?.forEach((client) => client.disconnect());
  realtimeServer?.rooms.shutdown();
  await realtimeServer?.io.close();
  vi.unstubAllEnvs();
});

async function client(id, { expiration = clock.now() + 240_000, version = 0, guest = false, fail = false } = {}) {
  const token = await issue(id, "socket", { name: id, type: guest ? "guest" : "credentials",
    authorityExpiresAt: expiration, authVersion: version }, Math.floor(clock.now() / 1000) + 180);
  const socket = connect("http://127.0.0.1:" + http.address().port, { autoConnect: false, reconnection: false,
    auth: { token }, transports: ["websocket"] });
  clients.push(socket);
  const ready = once(socket, fail ? "connect_error" : "state");
  socket.connect();
  return { socket, initial: (await ready)[0] };
}

it("lets a guest outlive a handshake ticket, then renews the same seat against the underlying identity expiry", async () => {
  const id = "guest:synthetic";
  const current = await client(id, { guest: true });
  expect(await current.socket.timeout(1000).emitWithAck("join", { mode: "create", capacity: 3 })).toEqual({ ok: true });
  const room = realtimeServer.rooms.members.get(id);
  const key = room.roster.get(id).key;
  clock.tick(181_000);
  expect(current.socket.connected).toBe(true);
  const expired = once(current.socket, "session:expired");
  const disconnected = once(current.socket, "disconnect");
  clock.tick(59_000);
  await Promise.all([expired, disconnected]);
  const renewed = await client(id, { guest: true });
  expect(renewed.initial.room.me).toBe(key);
  expect(room.roster.size).toBe(1);
  const denied = await client(id, { guest: true, fail: true, expiration: clock.now() });
  expect(denied.initial.message).toBe("INVALID_SESSION");
});

it("accepts a compatible version-zero account and revokes only the changed or deleted account", async () => {
  const own = await client("account-a");
  const peer = await client("account-b");
  versions.set("account-a", 1);
  const expired = once(own.socket, "disconnect");
  clock.tick(15_000);
  await expired;
  expect(peer.socket.connected).toBe(true);
  expect((await client("account-a", { fail: true })).initial.message).toBe("INVALID_SESSION");
  const renewed = await client("account-a", { version: 1 });
  versions.delete("account-a");
  const removed = once(renewed.socket, "disconnect");
  clock.tick(15_000);
  await removed;
  expect(peer.socket.connected).toBe(true);
});

it("keeps trusted address buckets distinct and lets direct requests share a bounded fallback", () => {
  vi.stubEnv("TRUST_PROXY", "0");
  const getKey = (address) => trustedClientAddress(address) ?? "direct";
  const rate = limiter(3);
  expect(rate(getKey("192.0.2.1"), 1, 10, 0)).toBe(true);
  expect(rate(getKey("192.0.2.2"), 1, 10, 0)).toBe(false);
  vi.stubEnv("TRUST_PROXY", "1");
  expect(getKey("::ffff:192.0.2.1")).toBe("192.0.2.1");
  expect(getKey("192.0.2.1, 192.0.2.2")).toBe("direct");
  expect(rate(getKey("192.0.2.1"), 1, 10, 0)).toBe(true);
  expect(rate(getKey("192.0.2.2"), 1, 10, 0)).toBe(true);
  expect(rate(getKey("192.0.2.3"), 1, 10, 0)).toBe(false);
  expect(rate(getKey("192.0.2.3"), 1, 10, 10)).toBe(true);
});
