import { randomUUID } from "node:crypto";
import { Server } from "socket.io";
import { z } from "zod";
import { Rooms } from "../game/rooms.js";
import { limiter, trustedClientAddress, verify } from "../../shared/security.js";
import { activeAccount, SOCKET_CHECK_GRACE_MS, SOCKET_CHECK_MS, socketAuthority } from "../../shared/session-authority.js";
import { frontendOrigin } from "../../shared/origins.js";
import { MAX_ANSWER_LENGTH } from "../../shared/answers.js";
import { CHAT_LIMIT } from "../../shared/chat.js";
import { normalizeChat } from "../game/chat.js";

const cap = z.int().min(2).max(20);
const id = z.string().max(80).min(1);
const room = z.object({ roomId: id });
const round = z.object({ roundId: id });
const action = round.extend({ requestId: id }).strict();
const inputWindow = z.enum(["discussion", "second-thoughts", "cursed", "rescue"]);
const chatMessage = room.extend({ text: z.string().max(CHAT_LIMIT) }).strict();
const chatMute = room.extend({ target: id, muted: z.boolean() }).strict();
const commands = {
  join: z.discriminatedUnion("mode", [
    z.object({ mode: z.literal("public"), code: z.string().trim().toUpperCase().regex(/^[A-F0-9]{8}$/u).optional() }),
    z.object({ mode: z.literal("create"), capacity: cap }),
    z.object({ mode: z.literal("private"), code: z.string().trim().toUpperCase().regex(/^[A-F0-9]{8}$/u) }),
  ]),
  leave: room,
  returnLobby: room,
  requeue: room,
  vote: room.extend({ yes: z.boolean(), generation: z.int().nonnegative() }),
  start: room,
  capacity: room.extend({ capacity: cap }),
  draft: round.extend({ seq: z.int().positive().max(2_000_000), text: z.string().max(MAX_ANSWER_LENGTH).regex(/^[^\p{Cc}\p{Cf}]*$/u) }),
  action: z.discriminatedUnion("kind", [
    action.extend({ kind: z.literal("select"), answerId: id, window: inputWindow }),
    action.extend({ kind: z.literal("lock"), window: inputWindow }),
    action.extend({ kind: z.literal("ready"), ready: z.boolean() }),
    action.extend({ kind: z.literal("purchase"), ability: z.int().min(1).max(11), target: id.optional(), answerId: id.optional() }),
    action.extend({ kind: z.literal("freeReroll") }),
    action.extend({ kind: z.literal("transfer"), target: id, amount: z.int().min(1).max(1_000_000) }),
    action.extend({ kind: z.literal("decline") }),
    action.extend({ kind: z.literal("categoryVote"), categoryId: id }),
    z.strictObject({ kind: z.literal("solve"), requestId: id, questionId: id, answer: z.int().min(0).max(10_000) }),
  ]),
};

const wallClock = { now: Date.now, set: setTimeout, clear: clearTimeout };

export function realtime(http, { clock, settings, catalog, audit, readConfig, db, authorityClock = wallClock }) {
  const boot = randomUUID();
  const addresses = limiter();
  const rates = limiter();
  const sockets = new Map();
  const allowedOrigin = frontendOrigin();
  const canUse = (socket) => socket && authorityClock.now() < socket.data.authorizedUntil;
  const io = new Server(http, {
    maxHttpBufferSize: 4096,
    serveClient: false,
    cors: { origin: allowedOrigin, methods: ["GET", "POST"] },
    allowRequest(request, done) {
      const { origin, "sec-fetch-site": site } = request.headers;
      const allowed = origin ? origin === allowedOrigin : site !== "cross-site";
      const address = trustedClientAddress(request.headers["x-real-ip"]) ?? request.socket.remoteAddress ?? "local";
      done(null, allowed && addresses(address, 200, 60_000));
    },
  });
  function sendHistory(socket, room, scope, key) {
    socket.emit("chat:history", { roomId: room.id, scope, messages: room.chat.history(scope, key), muted: room.chat.muted(key) });
  }
  const rooms = new Rooms({
    clock, settings, catalog, audit, readConfig,
    publish(id, value) {
      const socket = sockets.get(id);
      if (!canUse(socket)) return;
      socket.data.stateSequence = (socket.data.stateSequence ?? 0) + 1;
      socket.emit("state", { boot, sequence: socket.data.stateSequence, room: value });
      const roomId = value?.chatScope ? value.id : null;
      const scope = value?.chatScope ?? null;
      if (socket.data.chatRoom === roomId && socket.data.chatScope === scope) return;
      socket.data.chatRoom = roomId;
      socket.data.chatScope = scope;
      if (roomId) sendHistory(socket, rooms.rooms.get(roomId), scope, value.me);
    },
    publishChat(room, message) {
      if (!room.chatEnabled) return;
      for (const [id, seat] of room.roster) {
        const socket = sockets.get(id);
        const scope = room.chatScope(seat.key);
        if (canUse(socket) && socket.data.chatRoom === room.id && socket.data.chatScope === scope &&
            room.chat.visible(message, scope, seat.key)) socket.emit("chat:message", message);
      }
    },
  });

  io.use(async (socket, next) => {
    const token = socket.handshake.auth?.token;
    if (typeof token !== "string" || token.length > 2000) return next(new Error("INVALID_SESSION"));
    try {
      const now = authorityClock.now();
      const authority = socketAuthority(await verify(token, "socket", now));
      if (!authority || authority.expires <= now || !await stillAuthorized(authority)) throw new Error("INVALID_SESSION");
      socket.data.authority = authority;
      next();
    } catch {
      next(new Error("INVALID_SESSION"));
    }
  });

  async function stillAuthorized({ id, type, authVersion }) {
    return type === "guest" || Boolean(await activeAccount(db, id, type, authVersion));
  }

  function dispatch(identity, name, data) {
    const id = identity.id;
    if (name === "join") return rooms.join(identity, data);
    const current = rooms.members.get(id);
    if (!current || (data.roomId && current.id !== data.roomId)) return { error: "STALE_ROOM" };
    if (name === "leave") return rooms.leave(id, data.roomId);
    if (name === "returnLobby") return rooms.returnToLobby(id, data.roomId);
    if (name === "requeue") return rooms.requeue(id, data.roomId, identity);
    if (name === "vote") {
      current.advance();
      if (current.generation !== data.generation) {
        rooms.changed(current);
        return { error: "STALE_VOTE" };
      }
      const result = current.vote(id, data.yes);
      rooms.changed(current);
      return result;
    }
    if (name === "start") return current.startPrivate(id);
    if (name === "capacity") {
      const result = current.changeCapacity(id, data.capacity);
      rooms.changed(current);
      return result;
    }
    if (!current.match) return { error: "NO_MATCH" };
    const key = current.roster.get(id).key;
    if (name === "draft") {
      const draft = current.match.draft(key, data);
      if (!draft.error) rooms.publish(id, current.view(id));
      return draft;
    }
    return current.match.action(key, data);
  }

  io.on("connection", (socket) => {
    const authority = socket.data.authority;
    const { id, name, type } = authority;
    const identity = { id, name, type };
    let refreshTimer, cutoffTimer;
    const revoke = () => {
      socket.data.authorizedUntil = 0;
      socket.emit("session:expired");
      socket.disconnect();
    };
    const schedule = () => {
      const now = authorityClock.now();
      const guest = type === "guest";
      socket.data.authorizedUntil = Math.min(authority.expires, guest ? Infinity : now + SOCKET_CHECK_MS + SOCKET_CHECK_GRACE_MS);
      if (!canUse(socket)) return revoke();
      const delay = Math.min(0x7fffffff, socket.data.authorizedUntil - now);
      cutoffTimer = authorityClock.set(() => canUse(socket) ? schedule() : revoke(), delay);
      if (!guest && now + SOCKET_CHECK_MS < authority.expires) {
        refreshTimer = authorityClock.set(async () => {
          const valid = await stillAuthorized(authority).catch(() => false);
          if (sockets.get(id) !== socket) return;
          authorityClock.clear(cutoffTimer);
          if (valid) schedule();
          else revoke();
        }, SOCKET_CHECK_MS);
      }
    };
    const replaced = sockets.get(identity.id);
    sockets.set(identity.id, socket);
    if (replaced) {
      replaced.emit("replaced");
      replaced.disconnect();
    }
    socket.on("disconnect", () => {
      authorityClock.clear(refreshTimer);
      authorityClock.clear(cutoffTimer);
      if (sockets.get(identity.id) === socket) {
        sockets.delete(identity.id);
        rooms.connection(identity.id, false);
      }
    });
    schedule();
    if (!canUse(socket)) return;
    rooms.connection(identity.id, true);
    socket.on("chat:mute", (body, ack) => {
      if (typeof ack !== "function") return;
      if (sockets.get(id) !== socket) return ack({ error: "SESSION_REPLACED" });
      if (!canUse(socket)) return ack({ error: "INVALID_SESSION" });
      if (!rates(id + ":chat-mute", 12, 10_000)) return ack({ error: "RATE_LIMIT" });
      const parsed = chatMute.safeParse(body);
      if (!parsed.success) return ack({ error: "INVALID_REQUEST" });
      const current = rooms.members.get(id);
      const seat = current?.roster.get(id);
      if (!seat?.connected || current.id !== parsed.data.roomId) return ack({ error: "STALE_ROOM" });
      const scope = current.chatScope(seat.key);
      if (!scope) return ack({ error: "CHAT_DISABLED" });
      const { target, muted } = parsed.data;
      if (target === seat.key || (muted && ![...current.roster.values()].some(({ key }) => key === target))) {
        return ack({ error: "INVALID_CHAT_TARGET" });
      }
      if (!current.chat.mute(seat.key, target, muted)) return ack({ error: "CHAT_MUTE_LIMIT" });
      sendHistory(socket, current, scope, seat.key);
      return ack({ ok: true });
    });
    socket.on("chat:send", (body, ack) => {
      if (typeof ack !== "function") return;
      if (sockets.get(identity.id) !== socket) return ack({ error: "SESSION_REPLACED" });
      if (!canUse(socket)) return ack({ error: "INVALID_SESSION" });
      if (!rates(identity.id + ":chat", 4, 5000)) return ack({ error: "CHAT_RATE_LIMIT" });
      const parsed = chatMessage.safeParse(body);
      const text = parsed.success && normalizeChat(parsed.data.text);
      if (!text) return ack({ error: "INVALID_CHAT" });
      const current = rooms.members.get(identity.id);
      const seat = current?.roster.get(identity.id);
      if (!seat?.connected || current.id !== parsed.data.roomId || !rooms.rooms.has(current.id)) {
        return ack({ error: "STALE_ROOM" });
      }
      const scope = current.chatScope(seat.key);
      if (!scope) return ack({ error: "CHAT_DISABLED" });
      const actor = current.match?.player(seat.key) ?? seat;
      if (/@player/iu.test(text)) {
        const target = /^@player([1-9]\d?)\s+(.+)$/iu.exec(text);
        const recipient = target && current.match?.players.find(({ number, key }) => number === Number(target[1]) && key !== seat.key);
        if (!recipient || /@player/iu.test(target[2]) || current.chatScope(recipient.key) !== scope) return ack({ error: "INVALID_CHAT_TARGET" });
        current.chat.append(target[2], actor, scope, recipient);
      } else current.chat.append(text, actor, scope);
      return ack({ ok: true });
    });
    for (const [name, schema] of Object.entries(commands)) {
      socket.on(name, async (body, ack) => {
        if (typeof ack !== "function") return;
        if (sockets.get(identity.id) !== socket) return ack({ error: "SESSION_REPLACED" });
        if (!canUse(socket)) return ack({ error: "INVALID_SESSION" });
        const fast = name === "draft" || name === "action";
        if (!rates(identity.id + ":" + name, fast ? 30 : 8, fast ? 1000 : 5000)) {
          return ack({ error: "RATE_LIMIT" });
        }
        const parsed = schema.safeParse(body);
        if (!parsed.success) return ack({ error: "INVALID_REQUEST" });
        try { ack(await dispatch(identity, name, parsed.data)); }
        catch (error) {
          console.error("Realtime command failed", name, error.name);
          ack({ error: "INTERNAL_ERROR" });
        }
      });
    }
  });
  return { rooms, io };
}
