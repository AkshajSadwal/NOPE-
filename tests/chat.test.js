import { createServer } from "node:http";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { io as connectClient } from "socket.io-client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { makeCatalog } from "../backend/game/categories.js";
import { defaults } from "../backend/game/settings.js";
import { realtime } from "../backend/server/realtime.js";
import { issue } from "../shared/security.js";

let server, sockets, origin;

beforeEach(async () => {
  vi.stubEnv("SOCKET_SECRET", "test-only-socket-secret-for-room-chat");
  sockets = [];
  const http = createServer();
  const clock = { value: 1000, now: () => clock.value, set: () => null, clear: () => {} };
  server = realtime(http, {
    clock, settings: { ...defaults, ordinaryEvents: false },
    catalog: makeCatalog({ version: "test", categories: [] }), audit: () => {},
  });
  http.listen(0, "127.0.0.1");
  await once(http, "listening");
  origin = "http://127.0.0.1:" + http.address().port;
});

afterEach(async () => {
  for (const { socket } of sockets ?? []) socket.disconnect();
  server?.rooms.shutdown();
  await server?.io.close();
  vi.unstubAllEnvs();
});

async function player(id, name, type = "guest") {
  const token = await issue(id, "socket", { name, type }, "3m");
  const socket = connectClient(origin, { autoConnect: false, reconnection: false, auth: { token }, transports: ["websocket"] });
  const actor = {
    socket, room: null, messages: [], histories: [],
    command: (name, data) => socket.timeout(1200).emitWithAck(name, data),
    send: (text, roomId = actor.room.id) => actor.command("chat:send", { roomId, text }),
  };
  socket.on("state", ({ room }) => { actor.room = room; });
  socket.on("chat:history", (history) => actor.histories.push(history));
  socket.on("chat:message", (message) => actor.messages.push(message));
  sockets.push(actor);
  const state = once(socket, "state");
  socket.connect();
  await state;
  return actor;
}

async function join(actor, options) {
  const history = once(actor.socket, "chat:history");
  expect(await actor.command("join", options)).toEqual({ ok: true });
  return (await history)[0];
}

async function sendAndReceive(sender, receiver, text) {
  const message = once(receiver.socket, "chat:message");
  expect(await sender.send(text)).toEqual({ ok: true });
  return (await message)[0];
}

it("delivers authenticated chat only to its room, rejects bad inputs, and limits across reconnects", async () => {
  const guest = await player("guest:a", "Guest Alice");
  const account = await player("account:b", "Verified Nickname", "credentials");
  const stranger = await player("guest:c", "Other lobby");
  await join(guest, { mode: "create", capacity: 3 });
  const joined = await join(account, { mode: "private", code: guest.room.code });
  await join(stranger, { mode: "create", capacity: 2 });
  expect(joined.messages.map(({ text }) => text)).toEqual([
    "Guest Alice joined the lobby.", "Verified Nickname joined the lobby.",
  ]);
  const guestMessage = await sendAndReceive(guest, account, "  Hello    lobby! ");
  expect(guestMessage).toMatchObject({ roomId: guest.room.id, senderId: guest.room.me,
    senderType: "player", senderName: "Guest Alice", text: "Hello lobby!", createdAt: 1000 });
  const answer = await sendAndReceive(account, guest, "<img src=x>");
  expect(answer).toMatchObject({ text: "<img src=x>", senderName: "Verified Nickname", senderId: account.room.me });
  expect(account.messages.filter(({ id }) => id === guestMessage.id)).toHaveLength(1);
  expect(guest.messages.filter(({ id }) => id === guestMessage.id)).toHaveLength(1);
  expect(await stranger.send("can I join your chat?", guest.room.id)).toEqual({ error: "STALE_ROOM" });
  expect(stranger.messages).toEqual([]);
  expect(await account.command("chat:send", { roomId: guest.room.id, text: "Spoof", senderName: "Fake" }))
    .toEqual({ error: "INVALID_CHAT" });
  expect(await account.send(" ".repeat(12))).toEqual({ error: "INVALID_CHAT" });
  expect(await account.send("x".repeat(241))).toEqual({ error: "INVALID_CHAT" });
  expect(await account.send("too soon")).toEqual({ error: "CHAT_RATE_LIMIT" });
  account.socket.disconnect();
  const restored = await player("account:b", "Verified Nickname", "credentials");
  expect(await restored.send("still too soon")).toEqual({ error: "CHAT_RATE_LIMIT" });
  expect(restored.histories[0].messages.filter(({ id }) => id === guestMessage.id)).toHaveLength(1);
  expect(restored.histories[0].messages.filter(({ text }) => text === "Verified Nickname joined the lobby.")).toHaveLength(1);
});

it("restores only the newest 100 messages and preserves room history for spectators and private rematches", async () => {
  const host = await player("host", "Host");
  const spectator = await player("spectator", "Spectator");
  await join(host, { mode: "create", capacity: 2 });
  await join(spectator, { mode: "private", code: host.room.code });
  const room = server.rooms.rooms.get(host.room.id);
  spectator.socket.disconnect();
  for (let i = 0; i < 102; i++) room.chat.append("Earlier message " + i, room.roster.get("host"));
  const playerAgain = await player("spectator", "Spectator");
  const { messages } = playerAgain.histories[0];
  expect(messages).toHaveLength(100);
  expect(messages[0].text).toBe("Earlier message 2");
  expect(new Set(messages.map(({ id }) => id)).size).toBe(100);
  expect(await host.command("start", { roomId: room.id })).toEqual({ ok: true });
  expect(room.chat.messages.at(-1).text).toBe("The match has begun.");
  const duringWheel = await sendAndReceive(playerAgain, host, "During the wheel");
  room.match.players.find(({ key }) => key === playerAgain.room.me).alive = false;
  const eliminated = await sendAndReceive(playerAgain, host, "Still here");
  expect(eliminated.senderId).toBe(duringWheel.senderId);
  expect((await playerAgain.command("draft", { roundId: room.match.round.id, seq: 1, text: "no" })).error).toBeDefined();
  room.match.finish("WIN", [host.room.me]);
  expect(await host.command("returnLobby", { roomId: room.id })).toEqual({ ok: true });
  expect(host.room.match).toBeNull();
  expect(room.chat.messages.at(-1)).toEqual(eliminated);
  expect(await playerAgain.command("leave", { roomId: room.id })).toEqual({ ok: true });
  expect(room.chat.messages.at(-1).text).toBe("Spectator left the lobby.");
  expect(await host.command("leave", { roomId: room.id })).toEqual({ ok: true });
  expect(room.chat.messages).toEqual([]);
});

it("loads only the new room history after public Queue Again", async () => {
  const first = await player("public-a", "First");
  const second = await player("public-b", "Second");
  await join(first, { mode: "public" });
  await join(second, { mode: "public" });
  const old = server.rooms.rooms.get(first.room.id);
  old.lock();
  await sendAndReceive(first, second, "Old match message");
  old.match.finish("DRAW", old.match.players.map(({ key }) => key));
  const next = once(first.socket, "chat:history");
  expect(await first.command("requeue", { roomId: old.id })).toEqual({ ok: true });
  const [history] = await next;
  expect(history.roomId).not.toBe(old.id);
  expect(history.messages.map(({ text }) => text)).toEqual(["First joined the lobby."]);
  expect(second.room.id).toBe(old.id);
  expect(await first.send("stale", old.id)).toEqual({ error: "STALE_ROOM" });
  await delay(10);
  expect(second.histories).toHaveLength(1);
});
