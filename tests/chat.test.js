import { createServer } from "node:http";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { io as connectClient } from "socket.io-client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { makeCatalog } from "../backend/game/categories.js";
import { defaults } from "../backend/game/settings.js";
import * as random from "../backend/game/random.js";
import { realtime } from "../backend/server/realtime.js";
import { issue } from "../shared/security.js";
import { makeClock } from "./helpers/clock.js";

let server, sockets, origin, clock;

beforeEach(async () => {
  vi.stubEnv("SOCKET_SECRET", "test-only-socket-secret-for-room-chat");
  sockets = [];
  const http = createServer();
  clock = makeClock(1000);
  server = realtime(http, {
    clock, settings: { ...defaults, epicEvents: false, ordinaryEvents: false },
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
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

function atMatchState(actor, state) {
  return new Promise((resolve) => {
    const listener = ({ room }) => {
      if (room?.match?.state !== state) return;
      actor.socket.off("state", listener);
      resolve(room);
    };
    actor.socket.on("state", listener);
  });
}

it("reconnects to the same event selection and sends accepted choices only to their owner", async () => {
  Object.assign(server.rooms.settings, { ordinaryEvents: true, enabledEventIds: [13, 16], forcedEventId: 13, answerMode: "SELECT" });
  const host = await player("select-host", "Host");
  const guest = await player("select-guest", "Guest");
  await join(host, { mode: "create", capacity: 2 });
  await join(guest, { mode: "private", code: host.room.code });
  const selection = atMatchState(guest, "EVENT_SELECTION");
  await host.command("start", { roomId: host.room.id });
  const original = (await selection).match.round.selection;
  expect(original).toMatchObject({ candidates: [13, 16], selectedId: 13 });
  expect(host.room.match.round.selection).toEqual(original);
  guest.socket.disconnect();
  clock.tick(2300);
  const rejoined = await player("select-guest", "Guest");
  expect(rejoined.room.match.round.selection).toEqual(original);
  expect(rejoined.room.now - original.startedAt).toBe(2300);
  const announcement = atMatchState(rejoined, "EVENT_ANNOUNCEMENT");
  clock.tick(original.endsAt - clock.now());
  const announced = await announcement;
  expect(announced.match.round.event.id).toBe(original.selectedId);
  expect(announced.match.round.selection).toBeNull();
  const input = atMatchState(rejoined, "INPUT");
  clock.tick(announced.match.deadline - clock.now());
  const round = (await input).match.round;
  const own = atMatchState(rejoined, "INPUT");
  // Intentionally ignore the command acknowledgment, just as on a dropped reply.
  rejoined.socket.emit("draft", { roundId: round.id, seq: 1, text: round.choices[0] }, () => {});
  expect((await own).match.round.own).toMatchObject({ seq: 1, text: round.choices[0] });
  expect(host.room.match.round.own.seq).toBe(0);
});

it.each(["public", "private"])("synchronizes the Epic reveal and suppresses chat in a %s match", async (mode) => {
  const seed = Array.from({ length: 200 }, (_, i) => `socket-${i}`).find((value) => random.seeded(value + ":epic")() < 0.10);
  expect(seed).toBeDefined();
  vi.spyOn(random, "newSeed").mockReturnValue(seed);
  const { rooms } = server;
  const voice = { path: "/voices/demo.mp3", durationMs: 50 };
  Object.assign(rooms.settings, { epicEvents: true, voices: new Map([["elimination-1", voice], ["elimination-2", voice]]) });
  const [first, second, third] = await Promise.all([player("first", "First"), player("second", "Second"), player("third", "Third")]);
  rooms.preferred.capacity = 3;
  await join(first, mode === "private" ? { mode: "create", capacity: 3 } : { mode });
  await join(second, { mode, code: first.room.code });
  await join(third, { mode, code: first.room.code });
  const room = rooms.rooms.get(first.room.id);
  const intro = atMatchState(second, "EPIC_INTRO");
  if (mode === "public") clock.tick(room.deadline - clock.now());
  else expect(await first.command("start", { roomId: room.id })).toEqual({ ok: true });
  expect((await intro).match).toMatchObject({ variant: "epic", roundLimit: 3 });
  expect(await second.send("Blocked in Epic")).toEqual({ error: "CHAT_DISABLED" });
  const messages = second.messages.length;
  room.chat.publish({ id: "filtered", roomId: room.id });
  const pick = (actor, text, seq = 1) => actor.command("draft", { roundId: room.match.round.id, seq, text });
  const advance = async (state, actors = [first, second, third]) => {
    const snapshots = actors.map((actor) => atMatchState(actor, state));
    clock.tick(room.match.deadline - clock.now());
    return Promise.all(snapshots);
  };
  await advance("INPUT");
  expect(second.messages).toHaveLength(messages);
  await Promise.all([pick(first, "A"), pick(second, "A"), pick(third, "B")]);
  await advance("REVEAL");
  expect(third.room.match.roster.find(({ key }) => key === third.room.me).alive).toBe(false);
  expect(await third.send("Spectator chat")).toEqual({ error: "CHAT_DISABLED" });
  await advance("INPUT");
  expect(await pick(third, "A")).toEqual({ error: "INPUT_CLOSED" });
  await Promise.all([pick(first, "A"), pick(second, "B")]);
  const [tieA, tieB] = await advance("EPIC_TIE");
  expect(tieA.match.round.epic).toEqual(tieB.match.round.epic);
  expect(tieA.match.round).toMatchObject({ epic: { winner: null, totals: { A: 1, B: 1 } }, results: null, eliminationAudio: null });
  expect(tieA.match.roster.filter(({ alive }) => alive)).toHaveLength(2);
  clock.tick(rooms.settings.epicTieHoldMs + 10);
  third.socket.disconnect();
  const spectator = await player("third", "Third");
  expect(spectator.room.now).toBeGreaterThan(tieA.match.round.epic.coin.flipAt);
  expect(spectator.room.match.round.epic).toEqual(tieA.match.round.epic);
  expect(spectator.room.match.round.own.text).toBe("");
  expect(spectator.histories).toHaveLength(0);
  const landed = await advance("REVEAL", [first, second, spectator]);
  const winner = landed[0].match.round.epic.winner;
  expect(["A", "B"]).toContain(winner);
  for (const snapshot of landed) {
    expect(snapshot.match.round.epic.winner).toBe(winner);
    expect(snapshot.match.round.eliminationAudio).toMatchObject({ startedAt: tieA.match.round.epic.coin.landsAt });
    expect(snapshot.match.roster.filter(({ alive }) => alive)).toHaveLength(1);
  }
  const afterLanding = await player("third", "Third");
  expect(afterLanding.room.match.round.epic.winner).toBe(winner);
  expect(room.match.round.eliminationAudio).toEqual(afterLanding.room.match.round.eliminationAudio);
  await advance("FINISHED", [first, second, afterLanding]);
  expect(first.room.match.round.eliminationAudio).toBeNull();
  const history = once(first.socket, "chat:history");
  const command = mode === "private" ? "returnLobby" : "requeue";
  expect(await first.command(command, { roomId: room.id })).toEqual({ ok: true });
  await history;
  expect(first.room.chatEnabled).toBe(true);
  expect(await first.send("Back in chat")).toEqual({ ok: true });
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
  const duringRound = await sendAndReceive(playerAgain, host, "During the round");
  room.match.players.find(({ key }) => key === playerAgain.room.me).alive = false;
  const eliminated = await sendAndReceive(playerAgain, host, "Still here");
  expect(eliminated.senderId).toBe(duringRound.senderId);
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
