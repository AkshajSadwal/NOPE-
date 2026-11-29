import { createServer } from "node:http";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { io as connectClient } from "socket.io-client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { makeCatalog } from "../backend/game/categories.js";
import { defaults } from "../backend/game/settings.js";
import { randomUUID } from "node:crypto";
import { realtime } from "../backend/server/realtime.js";
import { loadVoices } from "../backend/server/voices.js";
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
    db: { user: { findUnique: async ({ where: { id } }) => ({ authVersion: 0, credentials: { userId: id } }) } },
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

async function player(id, name, type = "guest") {
  if (type === "guest" && !id.startsWith("guest:")) id = "guest:" + id;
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

it("restores purchases and settled quest rewards after reconnect without changing another seat’s wallet", async () => {
  server.rooms.settings.voices = loadVoices();
  const [host, buyer, peer] = await Promise.all([
    player("wallet-host", "Host"), player("wallet-buyer", "Buyer"), player("wallet-peer", "Peer"),
  ]);
  await join(host, { mode: "create", capacity: 3 });
  const code = host.room.code;
  await join(buyer, { mode: "private", code });
  await join(peer, { mode: "private", code });
  expect(await host.command("start", { roomId: host.room.id })).toEqual({ ok: true });
  const opened = [buyer, peer].map(async (actor) => {
    while (actor.room.match?.state !== "DISCUSSION") await once(actor.socket, "state");
  });
  clock.tick(15_000);
  await Promise.all(opened);
  expect(buyer.room.match).toMatchObject({ points: 3, state: "DISCUSSION" });
  const id = buyer.room.match.round.id;
  const key = buyer.room.me;
  const request = { kind: "purchase", ability: 4, roundId: id, requestId: "private-purchase" };
  const privateState = once(buyer.socket, "state");
  const publicPeer = once(peer.socket, "state");
  buyer.socket.emit("action", request, () => {}); // Deliberately ignore the ACK.
  const [ownPacket] = await privateState;
  const [theirPacket] = await publicPeer;
  expect(ownPacket.room.match).toMatchObject({ points: 2, lastAction: { requestId: request.requestId }, round: {
    own: { ledger: [{ amount: -1, label: "SAFE ZONE" }] },
  } });
  expect(ownPacket.room.match.round.own.safe).toHaveLength(1);
  const speech = ownPacket.room.match.voiceCues.find(({ name }) => name === "ability-safe-zone");
  expect(speech?.url).toContain("/voices/ability-safe-zone.mp3");
  expect(theirPacket.room.match).toMatchObject({ points: 3, round: { own: { safe: [], ledger: [] } } });
  expect(theirPacket.room.match).not.toHaveProperty("lastAction");
  expect(theirPacket.room.match.voiceCues.map(({ name }) => name)).toEqual(["discussion-start"]);
  expect(theirPacket.room.match.roster.find((row) => row.key === key)).not.toHaveProperty("points");
  expect(theirPacket.room.match.round).not.toHaveProperty("openQuests");
  const sawDisconnect = once(peer.socket, "state");
  buyer.socket.disconnect();
  await sawDisconnect;
  const restored = await player("wallet-buyer", "Buyer");
  expect(restored.room.me).toBe(key);
  expect(restored.room.match).toMatchObject({ points: 2, lastAction: { requestId: request.requestId } });
  expect(restored.room.match.round.own.safe).toEqual(ownPacket.room.match.round.own.safe);
  expect(restored.room.match.voiceCues.filter(({ name }) => name === "ability-safe-zone")).toEqual([speech]);
  expect(await restored.command("action", request)).toEqual({ ok: true });
  expect(await restored.command("action", { ...request, ability: 2 })).toEqual({ error: "REQUEST_REUSED" });
  expect(restored.room.match.points).toBe(2);

  const match = server.rooms.members.get("guest:wallet-buyer").match;
  const round = match.round;
  round.states.get(host.room.me).quest = { id: 2, targets: [], choices: [] };
  round.states.get(key).quest = { id: 5, targets: [host.room.me], choices: [] };
  round.states.get(peer.room.me).quest = null;
  const safe = round.category.answers.filter(({ id: answerId }) => answerId !== round.threats.ai.id && !round.threats.high.includes(answerId));
  for (const [actor, answer] of [[host, safe[0]], [restored, safe[0]], [peer, safe[1]]]) {
    expect(await actor.command("action", { kind: "select", roundId: id, requestId: "select", window: "discussion", answerId: answer.id }))
      .toEqual({ ok: true });
  }
  const closing = [host, restored, peer].map(async (actor) => {
    while (actor.room.match?.state !== "REVEAL") await once(actor.socket, "state");
  });
  clock.tick(match.deadline - clock.now());
  await Promise.all(closing);
  expect([host, restored, peer].map(({ room }) => room.match.points)).toEqual([4, 3, 2]);
  const rewards = restored.room.match.voiceCues.filter(({ name }) => name === "point-reward");
  expect(rewards).toHaveLength(1);
  expect(peer.room.match.voiceCues.some(({ name }) => name === "point-reward")).toBe(false);
  expect(peer.room.match.pointRewardRevision).toBe(0);
  const disconnected = once(peer.socket, "state");
  restored.socket.disconnect();
  await disconnected;
  const settled = await player("wallet-buyer", "Buyer");
  expect(settled.room.match).toMatchObject({ points: 3, pointRewardRevision: 1, round: {
    own: { ledger: [{ amount: -1, label: "SAFE ZONE" }, { amount: 2, label: "Quest reward" }, { amount: -1, label: "Survival cost" }] },
  } });
  expect(settled.room.match.voiceCues.filter(({ name }) => name === "point-reward")).toEqual(rewards);
  round.finish();
  expect(match.view(key).points).toBe(3);
});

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

it("isolates player-number PMs and eliminated chat during live delivery and reconnect", async () => {
  const actors = await Promise.all(Array.from({ length: 5 }, (_, index) => player("player:" + index, "Guest " + index)));
  const [first, second, third, fourth, fifth] = actors;
  await join(first, { mode: "create", capacity: 5 });
  for (const actor of actors.slice(1)) await join(actor, { mode: "private", code: first.room.code });
  const room = server.rooms.rooms.get(first.room.id);
  expect(await first.command("start", { roomId: room.id })).toEqual({ ok: true });
  const discussions = actors.map(({ socket }) => once(socket, "chat:history"));
  clock.tick(room.match.deadline - clock.now());
  await Promise.all(discussions);
  expect((await sendAndReceive(first, second, "@player2 a private plan")).recipientId).toBe(second.room.me);
  expect(await first.send("hey @player2 do not broadcast this")).toEqual({ error: "INVALID_CHAT_TARGET" });
  expect(third.messages.filter(({ scope }) => scope !== "lobby")).toHaveLength(0);
  const round = room.match.round;
  const answerId = round.category.answers.find(({ id }) => id !== round.threats.ai.id).id;
  for (const state of round.states.values()) state.quest = null;
  for (const actor of [first, second, third]) {
    expect(await actor.command("action", { kind: "select", roundId: round.id, requestId: randomUUID(),
      window: "discussion", answerId })).toEqual({ ok: true });
  }
  const outcomes = [fourth, fifth].map(({ socket }) => once(socket, "chat:history"));
  clock.tick(room.match.deadline - clock.now());
  for (const [history] of await Promise.all(outcomes)) {
    expect(history.scope.endsWith(":eliminated")).toBe(true);
    expect(history.messages).toEqual([]);
  }
  expect(await fourth.send("@player1 try reaching living players")).toEqual({ error: "INVALID_CHAT_TARGET" });
  await sendAndReceive(fourth, fifth, "Eliminated-only chat");
  third.socket.disconnect();
  fourth.socket.disconnect();
  const stillLiving = await player("player:2", "Guest 2");
  const eliminated = await player("player:3", "Guest 3");
  expect(stillLiving.histories[0].messages).toEqual([]);
  expect(eliminated.histories[0].messages.map(({ text }) => text)).toEqual(["Eliminated-only chat"]);
  expect(first.messages.filter(({ scope }) => scope !== "lobby").map(({ text }) => text)).toEqual(["a private plan"]);
});
it("keeps public-lobby mutes private, preserves them on reconnect and restores chat on unmute", async () => {
  const sender = await player("guest:mute-sender", "Sender");
  const recipient = await player("account:mute-recipient", "Recipient", "credentials");
  const observer = await player("guest:mute-observer", "Observer");
  for (const actor of [sender, recipient, observer]) await join(actor, { mode: "public" });
  expect(recipient.room.id).toBe(sender.room.id);
  const initial = await sendAndReceive(sender, recipient, "Before muting");
  const command = { roomId: sender.room.id, target: sender.room.me, muted: true };
  const muted = once(recipient.socket, "chat:history");
  expect(await recipient.command("chat:mute", command)).toEqual({ ok: true });
  const [history] = await muted;
  expect(history.muted).toEqual([sender.room.me]);
  expect(history.messages.some(({ id }) => id === initial.id)).toBe(false);
  const message = await sendAndReceive(sender, observer, "While muted");
  expect(recipient.messages.some(({ id }) => id === message.id)).toBe(false);
  expect(observer.histories.at(-1).muted).toEqual([]);
  recipient.socket.disconnect();
  const restored = await player("account:mute-recipient", "Recipient", "credentials");
  expect(restored.room.me).toBe(recipient.room.me);
  expect(restored.histories[0].muted).toEqual([sender.room.me]);
  expect(restored.histories[0].messages.some(({ id }) => id === message.id)).toBe(false);
  expect(await restored.command("chat:mute", { ...command, roomId: "other-room" })).toEqual({ error: "STALE_ROOM" });
  const unmuted = once(restored.socket, "chat:history");
  expect(await restored.command("chat:mute", { ...command, muted: false })).toEqual({ ok: true });
  expect((await unmuted)[0].muted).toEqual([]);
  await sendAndReceive(sender, restored, "After unmute");
});

it("scores one simultaneous correct answer and isolates a second room", async () => {
  const [first, second, third, fourth] = await Promise.all([
    player("race-first", "First"), player("race-second", "Second"), player("race-third", "Third"), player("race-fourth", "Fourth"),
  ]);
  await Promise.all([join(first, { mode: "create", capacity: 2 }), join(third, { mode: "create", capacity: 2 })]);
  await Promise.all([join(second, { mode: "private", code: first.room.code }), join(fourth, { mode: "private", code: third.room.code })]);
  expect(first.room.id).not.toBe(third.room.id);
  await Promise.all([first, third].map(async (actor) => {
    expect(await actor.command("start", { roomId: actor.room.id })).toEqual({ ok: true });
  }));
  const matches = [first, third].map(({ room }) => server.rooms.rooms.get(room.id).match);
  clock.tick(matches[0].deadline - clock.now());
  const input = { kind: "solve", questionId: matches[0].finale.question.id, answer: matches[0].finale.question.solution };
  const submissions = await Promise.all([first, second].map((actor) => actor.command("action", { ...input, requestId: randomUUID() })));
  expect(submissions.filter(({ ok }) => ok)).toHaveLength(1);
  expect(submissions.filter(({ error }) => error === "QUESTION_CLOSED")).toHaveLength(1);
  expect([...matches[0].finale.scores.values()].sort()).toEqual([0, 1]);
  expect([...matches[1].finale.scores.values()]).toEqual([0, 0]);
});

it("caps lobby history and restores it only after a private match returns to the lobby", async () => {
  const [host, guest] = await Promise.all([player("history-host", "Host"), player("history-guest", "Guest")]);
  await join(host, { mode: "create", capacity: 2 });
  await join(guest, { mode: "private", code: host.room.code });
  const room = server.rooms.rooms.get(host.room.id);
  guest.socket.disconnect();
  for (let i = 0; i < 102; i++) room.chat.append("Earlier message " + i, room.roster.get("guest:history-host"));
  const restored = await player("history-guest", "Guest");
  expect(restored.histories[0].messages).toHaveLength(100);
  expect(restored.histories[0].messages[0].text).toBe("Earlier message 2");
  expect(await host.command("start", { roomId: room.id })).toEqual({ ok: true });
  expect(await restored.send("Chat during duel")).toEqual({ error: "CHAT_DISABLED" });
  room.match.finish("WIN", [host.room.me]);
  const back = once(restored.socket, "chat:history");
  expect(await host.command("returnLobby", { roomId: room.id })).toEqual({ ok: true });
  expect((await back)[0].messages).toHaveLength(100);
});

it("loads only new lobby history after public Queue Again", async () => {
  const [first, second] = await Promise.all([player("public-a", "First"), player("public-b", "Second")]);
  await join(first, { mode: "public" });
  await join(second, { mode: "public" });
  const old = server.rooms.rooms.get(first.room.id);
  await sendAndReceive(first, second, "Old lobby message");
  old.lock();
  old.match.finish("DRAW", old.match.players.map(({ key }) => key));
  const next = once(first.socket, "chat:history");
  expect(await first.command("requeue", { roomId: old.id })).toEqual({ ok: true });
  const [history] = await next;
  expect(history.roomId).not.toBe(old.id);
  expect(history.messages.map(({ text }) => text)).toEqual(["First joined the lobby."]);
  expect(await first.send("stale", old.id)).toEqual({ error: "STALE_ROOM" });
  await delay(5);
  expect(second.histories).toHaveLength(1);
});
