import { randomUUID } from "node:crypto";
import { Server } from "socket.io";
import { z } from "zod";
import { Rooms } from "../game/rooms.js";
import { limiter, trustedClientAddress, verify } from "../../shared/security.js";
import { frontendOrigin } from "../../shared/origins.js";
import { MAX_ANSWER_LENGTH } from "../../shared/answers.js";
import { CHAT_LIMIT } from "../../shared/chat.js";
import { normalizeChat } from "../game/chat.js";

const cap = z.int().min(2).max(20);
const id = z.string().max(80).min(1);
const room = z.object({ roomId: id });
const round = z.object({ roundId: id });
const answerWindow = round.extend({ inputPhase: z.enum(["initial", "reconsideration"]).optional() });
const chatMessage = room.extend({ text: z.string().max(CHAT_LIMIT) }).strict();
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
  draft: answerWindow.extend({ seq: z.int().positive().max(2_000_000), text: z.string().max(MAX_ANSWER_LENGTH).regex(/^[^\p{Cc}\p{Cf}]*$/u) }),
  assist: answerWindow,
  ballot: round.extend({ stage: z.enum(["PREDICT", "CATEGORY_VOTE", "FATE_VOTE"]), value: z.union([z.int(), id]) }),
};

export function realtime(http, { clock, settings, catalog, audit, readConfig }) {
  const boot = randomUUID();
  const addresses = limiter();
  const rates = limiter();
  const sockets = new Map();
  const allowedOrigin = frontendOrigin();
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
  const rooms = new Rooms({
    clock, settings, catalog, audit, readConfig,
    publish(id, value) {
      const socket = sockets.get(id);
      if (!socket) return;
      socket.data.stateSequence = (socket.data.stateSequence ?? 0) + 1;
      socket.emit("state", { boot, sequence: socket.data.stateSequence, room: value });
      const roomId = value?.chatEnabled ? value.id : null;
      if (socket.data.chatRoom === roomId) return;
      socket.data.chatRoom = roomId;
      if (roomId) socket.emit("chat:history", { roomId, messages: rooms.rooms.get(roomId).chat.messages });
    },
    publishChat(room, message) {
      if (!room.chatEnabled) return;
      for (const id of room.roster.keys()) {
        const socket = sockets.get(id);
        if (socket?.data.chatRoom === room.id) socket.emit("chat:message", message);
      }
    },
  });

  io.use(async (socket, next) => {
    const token = socket.handshake.auth?.token;
    if (typeof token !== "string" || token.length > 2000) return next(new Error("INVALID_SESSION"));
    try {
      const claims = await verify(token, "socket");
      socket.data.identity = { id: claims.sub, name: claims.name, type: claims.type };
      next();
    } catch {
      next(new Error("INVALID_SESSION"));
    }
  });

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
    if (name === "assist") return current.match.assist(key, data.roundId, data.inputPhase);
    if (name === "draft") {
      const draft = current.match.draft(key, data);
      if (!draft.error && (current.match.epicActive || current.match.round.inputMode === "SELECT" || current.match.inputPhase)) {
        // Selection reconciliation survives a lost acknowledgment. Only the submitting seat receives its draft.
        rooms.publish(id, current.view(id));
      }
      return draft;
    }
    return current.match[name](key, data);
  }

  io.on("connection", (socket) => {
    const identity = socket.data.identity;
    const replaced = sockets.get(identity.id);
    sockets.set(identity.id, socket);
    if (replaced) {
      replaced.emit("replaced");
      replaced.disconnect();
    }
    rooms.connection(identity.id, true);
    socket.on("chat:send", (body, ack) => {
      if (typeof ack !== "function") return;
      if (sockets.get(identity.id) !== socket) return ack({ error: "SESSION_REPLACED" });
      if (!rates(identity.id + ":chat", 4, 5000)) return ack({ error: "CHAT_RATE_LIMIT" });
      const parsed = chatMessage.safeParse(body);
      const text = parsed.success && normalizeChat(parsed.data.text);
      if (!text) return ack({ error: "INVALID_CHAT" });
      const current = rooms.members.get(identity.id);
      const seat = current?.roster.get(identity.id);
      if (!seat?.connected || current.id !== parsed.data.roomId || !rooms.rooms.has(current.id)) {
        return ack({ error: "STALE_ROOM" });
      }
      if (!current.chatEnabled) return ack({ error: "CHAT_DISABLED" });
      // The nickname comes from the current server-issued ticket. The public
      // sender identifier is the room seat key, never an account or guest ID.
      current.chat.append(text, { key: seat.key, name: identity.name });
      return ack({ ok: true });
    });
    for (const [name, schema] of Object.entries(commands)) {
      socket.on(name, async (body, ack) => {
        if (typeof ack !== "function") return;
        if (sockets.get(identity.id) !== socket) return ack({ error: "SESSION_REPLACED" });
        if (!rates(identity.id + ":" + name, name === "draft" ? 30 : 8, name === "draft" ? 1000 : 5000)) {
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
    socket.on("disconnect", () => {
      if (sockets.get(identity.id) === socket) {
        sockets.delete(identity.id);
        rooms.connection(identity.id, false);
      }
    });
  });
  return { rooms, io };
}
