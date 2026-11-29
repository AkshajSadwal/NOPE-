import { randomBytes, randomUUID } from "node:crypto";
import { Match } from "./match.js";
import { RoomChat } from "./chat.js";
import { EVENT_SPIN_VOICE } from "./settings.js";

const countdownStates = ["COUNTDOWN_VOTE", "COUNTDOWN_FULL"];
const threshold = (occupancy) => Math.ceil(occupancy * 0.75);
const code = () => randomBytes(5).toString("hex").slice(0, 8).toUpperCase();

export class Lobby {
  constructor({ mode, capacity, clock, settings, onChange, onStart, audit, publishChat = () => {} }) {
    this.id = randomUUID();
    this.mode = mode;
    this.capacity = capacity;
    this.code = code();
    this.clock = clock;
    this.settings = settings;
    this.onChange = onChange;
    this.onStart = onStart;
    this.audit = audit;
    this.roster = new Map();
    this.chat = new RoomChat(this.id, clock, (message) => publishChat(this, message));
    this.status = "WAITING";
    this.host = null;
    this.generation = 0;
    this.deadline = null;
  }

  get size() { return this.roster.size; }
  get yes() { return [...this.roster.values()].filter((seat) => seat.yes).length; }
  get accepting() { return this.status !== "RUNNING" && !this.match && this.size < this.capacity; }
  get countDown() { return countdownStates.includes(this.status); }
  get chatEnabled() { return this.match ? this.match.chatEnabled : this.status !== "RUNNING"; }

  chatScope(key) {
    if (!this.chatEnabled) return null;
    if (!this.match) return "lobby";
    const person = this.match.player(key);
    return person && !person.quit ? this.match.id + ":" + (person.alive ? "living" : "eliminated") : null;
  }

  transition(status, duration, reason) {
    this.clock.clear(this.timer);
    this.status = status;
    this.deadline = duration == null ? null : this.clock.now() + duration;
    const generation = ++this.generation;
    if (duration != null) {
      const expire = () => {
        if (this.generation !== generation) return;
        const remaining = this.deadline - this.clock.now();
        if (remaining > 0) this.timer = this.clock.set(expire, Math.ceil(remaining));
        else {
          this.advance();
          this.onChange(this);
        }
      };
      this.timer = this.clock.set(expire, duration);
    }
    this.record("transition", reason);
  }

  record(action, reason = null) {
    this.audit("lobby", { roomId: this.id, mode: this.mode, at: this.clock.now(), action, reason,
      size: this.size, yes: this.yes, needed: threshold(this.size), state: this.status,
      generation: this.generation, deadline: this.deadline });
  }

  advance() {
    if (this.deadline == null || this.clock.now() < this.deadline) return;
    if (this.status === "COUNTDOWN_GRACE") {
      this.transition("WAITING", null, "GRACE_ENDED");
      this.evaluate();
    } else if (this.countDown) {
      const expected = this.status === "COUNTDOWN_FULL" ? this.size === this.capacity
        : this.size >= 5 && this.size < this.capacity && this.yes >= threshold(this.size);
      if (expected) this.lock();
      else this.transition("COUNTDOWN_GRACE", this.settings.graceMs, "ELIGIBILITY_CHANGED");
    }
  }

  evaluate() {
    if (this.status === "RUNNING" || this.match || this.mode !== "public" || this.status === "COUNTDOWN_GRACE") return;
    const status = this.size === this.capacity ? "COUNTDOWN_FULL"
      : this.size < 5 ? "WAITING" : this.yes >= threshold(this.size) ? "COUNTDOWN_VOTE" : "VOTING";
    if (status !== this.status) this.transition(status, countdownStates.includes(status) ? this.settings.votedMs : null, "ELIGIBILITY");
  }

  join(identity) {
    this.advance();
    if (this.roster.has(identity.id)) return { ok: true };
    if (!this.accepting) return { error: "ROOM_CLOSED" };
    const seat = { ...identity, key: randomUUID(), connected: true, yes: false };
    this.roster.set(identity.id, seat);
    this.chat.append(seat.name + " joined the lobby.");
    if (this.mode === "private" && !this.host) this.host = seat.key;
    if (this.status === "COUNTDOWN_VOTE" && this.size < this.capacity && this.yes < threshold(this.size)) {
      this.transition("COUNTDOWN_GRACE", this.settings.graceMs, "JOIN_DILUTED_VOTE");
    }
    this.evaluate();
    this.record("join");
    return { ok: true };
  }

  leave(id) {
    this.advance();
    const seat = this.roster.get(id);
    if (!seat) return;
    this.clock.clear(seat.disconnectTimer);
    this.roster.delete(id);
    this.chat.forget(seat.key);
    if (!this.roster.size) this.chat.clear();
    else if (!this.match) this.chat.append(seat.name + " left the lobby.");
    if (this.match) this.match.forfeit(seat.key, false);
    else {
      if (seat.key === this.host) this.host = [...this.roster.values()].find(({ connected }) => connected)?.key ??
        this.roster.values().next().value?.key ?? null;
      if (this.countDown) this.transition("COUNTDOWN_GRACE", this.settings.graceMs, "PLAYER_LEFT");
      this.evaluate();
    }
    this.record("leave");
  }

  vote(id, yes) {
    this.advance();
    const seat = this.roster.get(id);
    if (this.mode !== "public" || !seat || this.size < 5 ||
      !["VOTING", "COUNTDOWN_GRACE"].includes(this.status)) return { error: "VOTE_CLOSED" };
    seat.yes = yes;
    this.evaluate();
    this.record("vote");
    return { ok: true };
  }

  startPrivate(id) {
    if (this.status === "RUNNING" && !this.match) return { error: "MATCH_STARTING" };
    if (this.match || this.mode !== "private" || this.roster.get(id)?.key !== this.host) return { error: "HOST_ONLY" };
    if (this.size < 2) return { error: "NEED_TWO_PLAYERS" };
    return this.lock() ?? { ok: true };
  }

  changeCapacity(id, capacity) {
    if (this.status === "RUNNING" && !this.match) return { error: "MATCH_STARTING" };
    if (this.match || this.mode !== "private" || this.roster.get(id)?.key !== this.host) return { error: "HOST_ONLY" };
    if (capacity < this.size) return { error: "CAPACITY_TOO_SMALL" };
    this.capacity = capacity;
    this.record("capacity");
    return { ok: true };
  }

  lock() {
    if (this.status === "RUNNING" || this.match) return;
    this.startError = null;
    this.transition("RUNNING", null, "ROSTER_LOCKED");
    return this.onStart(this);
  }

  setConnection(id, connected) {
    const seat = this.roster.get(id);
    if (!seat) return;
    this.clock.clear(seat.disconnectTimer);
    seat.connected = connected;
    if (this.match) {
      const player = this.match.players.find(({ key }) => key === seat.key);
      player.connected = connected;
    } else if (!connected) {
      if (this.mode === "private" && seat.key === this.host) {
        this.host = [...this.roster.values()].find((other) => other.connected)?.key ?? this.host;
      }
      seat.disconnectTimer = this.clock.set(() => {
        if (this.match || seat.connected || this.roster.get(id) !== seat) return;
        this.onDeparture(id, this);
      }, this.settings.reconnectMs);
    }
    this.record(connected ? "reconnect" : "disconnect");
  }

  view(id) {
    const seat = this.roster.get(id);
    return { id: this.id, code: this.code, mode: this.mode, capacity: this.capacity, me: seat.key,
      host: this.host, now: this.clock.now(), state: this.status, deadline: this.deadline, generation: this.generation,
      youVoted: seat.yes, yes: this.yes, needed: threshold(this.size),
      spinAudioUrl: this.settings.voices?.get(EVENT_SPIN_VOICE)?.url ?? null,
      roster: [...this.roster.values()].map(({ key, name, connected }) => ({ key, name, connected })),
      match: this.match?.view(seat.key) ?? null, chatEnabled: this.chatEnabled, chatScope: this.chatScope(seat.key),
      startError: this.startError ?? null };
  }
}

export class Rooms {
  constructor({ clock, settings, catalog, audit, publish, publishChat, readConfig }) {
    Object.assign(this, { clock, settings, catalog, audit, publish, publishChat, readConfig });
    this.rooms = new Map();
    this.members = new Map();
    this.codes = new Map();
    this.preferred = this.create("public", 10);
    this.standby = this.create("public", 10);
  }

  create(mode, capacity) {
    const room = new Lobby({ mode, capacity, clock: this.clock, settings: this.settings, audit: this.audit, publishChat: this.publishChat,
      onStart: (current) => this.start(current), onChange: (current) => this.changed(current) });
    room.onDeparture = (id, current) => { if (this.members.get(id) === current) this.leave(id); };
    // Public lobbies have codes too: invitations target the current waiting room.
    // Regenerate on collisions rather than leaving matchmaking without a lobby.
    while (this.codes.has(room.code)) room.code = code();
    this.codes.set(room.code, room);
    this.rooms.set(room.id, room);
    return room;
  }

  rebalance() {
    if (!this.preferred.accepting) {
      this.preferred = this.standby;
      this.standby = this.create("public", 10);
    }
    // Reunite matchmaking with a displaced lobby after a full countdown cancels.
    if (!this.preferred.size) {
      const displaced = [...this.rooms.values()].filter((room) =>
        room.mode === "public" && room.accepting && room.size > 0).sort((a, b) => b.size - a.size)[0];
      if (displaced) {
        this.close(this.preferred);
        this.preferred = displaced;
      }
    }
  }

  join(identity, { mode, code: invite, capacity }) {
    const old = this.members.get(identity.id);
    if (old) {
      // Never silently ignore a direct invitation to a different room.
      if (invite && invite !== old.code) return { error: "ALREADY_IN_ROOM" };
      if (mode === "public" && old.mode !== "public") return { error: "ALREADY_IN_ROOM" };
      return { ok: true };
    }
    this.rebalance();
    let room;
    if (mode === "public") {
      // A public invite tries the shared lobby first. Even after the original
      // public room expires, the invitation still joins public matchmaking.
      const target = invite ? this.codes.get(invite) : null;
      room = target?.mode === "public" && target.accepting ? target : this.preferred;
    }
    else if (mode === "create") {
      if (this.rooms.size >= this.settings.maxRooms) return { error: "SERVER_BUSY" };
      room = this.create("private", capacity);
      if (!room) return { error: "RETRY_CODE" };
    } else room = this.codes.get(invite);
    if (!room) return { error: "ROOM_NOT_FOUND" };
    // Public invitation targets a specific waiting room while it is accepting.
    // If the public match already started or the room filled, join the ordinary
    // public matchmaking queue instead of leaving the invitee stranded.
    if (room.mode === "public" && !room.accepting) {
      this.rebalance();
      room = this.preferred;
    }
    if (room.mode === "public" && this.rooms.size >= this.settings.maxRooms && !room.size) return { error: "SERVER_BUSY" };
    const result = room.join(identity);
    if (result.ok) {
      this.members.set(identity.id, room);
      this.changed(room);
    } else if (room.match) this.rebalance();
    return result;
  }

  leave(id, expected) {
    const room = this.members.get(id);
    if (!room || (expected && room.id !== expected)) return { error: "STALE_ROOM" };
    this.members.delete(id);
    room.leave(id);
    this.publish(id, null);
    this.changed(room);
    return { ok: true };
  }

  // A completed private match returns to its existing lobby: same code, seats,
  // capacity and current host. Every remaining member sees the lobby together.
  returnToLobby(id, expected) {
    const room = this.members.get(id);
    if (!room || room.id !== expected) return { error: "STALE_ROOM" };
    if (room.mode !== "private") return { error: "PRIVATE_ROOM_ONLY" };
    if (!room.match?.result) return { error: "MATCH_NOT_FINISHED" };

    room.match.clearTimers();
    this.clock.clear(room.cleanup);
    room.cleanup = null;
    room.match = null;
    for (const seat of room.roster.values()) seat.yes = false;
    room.transition("WAITING", null, "RETURN_TO_PRIVATE_LOBBY");

    // A player who left or disconnected during the match must not remain host
    // when a connected member is available. Re-arm the lobby reconnect grace
    // for seats that were offline at the moment the match ended.
    if (![...room.roster.values()].some((seat) => seat.key === room.host && seat.connected)) {
      room.host = [...room.roster.values()].find((seat) => seat.connected)?.key ??
        room.roster.values().next().value?.key ?? null;
    }
    for (const [memberId, seat] of room.roster) {
      if (!seat.connected) room.setConnection(memberId, false);
    }
    this.changed(room);
    return { ok: true };
  }

  // Requeue into a fresh, accepting public lobby rather than reviving a match.
  requeue(id, expected, identity) {
    const room = this.members.get(id);
    if (!room || room.id !== expected) return { error: "STALE_ROOM" };
    if (room.mode !== "public") return { error: "PUBLIC_ROOM_ONLY" };
    if (!room.match?.result) return { error: "MATCH_NOT_FINISHED" };
    this.rebalance();
    if (this.rooms.size >= this.settings.maxRooms && !this.preferred.size) return { error: "SERVER_BUSY" };
    this.leave(id, expected);
    return this.join(identity, { mode: "public" });
  }

  changed(room) {
    this.rebalance();
    if (!room.size && ![this.preferred, this.standby].includes(room)) {
      if (room.match && !room.match.result) room.match.void("ALL_PLAYERS_LEFT");
      this.close(room);
      return;
    }
    for (const id of room.roster.keys()) this.publish(id, room.view(id));
    if (room.match?.result && !room.cleanup && this.rooms.has(room.id)) {
      room.cleanup = this.clock.set(() => this.close(room), this.settings.completedTtl);
    }
  }

  start(room) {
    if (!this.readConfig) return this.createMatch(room, this.settings);
    this.changed(room);
    return this.startWithConfig(room);
  }

  async startWithConfig(room) {
    let config;
    try {
      config = await this.readConfig();
    } catch (error) {
      console.error("Match configuration unavailable", error.code ?? error.name);
    }
    if (!this.rooms.has(room.id)) return { error: "STALE_ROOM" };
    const error = !config ? "CONFIG_UNAVAILABLE" : room.size < 2 ? "NEED_TWO_PLAYERS" : null;
    if (error) {
      room.startError = error;
      room.transition(room.mode === "public" ? "COUNTDOWN_GRACE" : "WAITING",
        room.mode === "public" ? this.settings.graceMs : null, error);
      this.changed(room);
      return { error };
    }
    const { rules, ordinaryEvents, epicEvents, enabledEventIds, forcedEventId, version } = config;
    return this.createMatch(room, { ...this.settings, rules, ordinaryEvents, epicEvents, enabledEventIds,
      forcedEventId, configVersion: version });
  }

  createMatch(room, settings) {
    room.match = new Match({
      id: randomUUID(), mode: room.mode, capacity: room.capacity, players: [...room.roster.values()],
      catalog: this.catalog, clock: this.clock, settings, audit: this.audit,
      notify: () => this.changed(room),
    });
    for (const seat of room.roster.values()) this.clock.clear(seat.disconnectTimer);
    this.rebalance();
    try { room.match.start(); }
    catch (error) {
      console.error("Match start failed", room.id, error.name);
      room.match.void("INTERNAL_ERROR");
    }
    return { ok: true };
  }

  connection(id, connected) {
    const room = this.members.get(id);
    if (!room) {
      if (connected) this.publish(id, null);
      return;
    }
    room.setConnection(id, connected);
    this.changed(room);
  }

  close(room) {
    this.clock.clear(room.timer);
    room.match?.clearTimers();
    this.clock.clear(room.cleanup);
    this.rooms.delete(room.id);
    room.chat.clear();
    if (room.code) this.codes.delete(room.code);
    for (const [id, seat] of room.roster) {
      this.clock.clear(seat.disconnectTimer);
      if (this.members.get(id) === room) {
        this.members.delete(id);
        this.publish(id, null);
      }
    }
  }

  shutdown() {
    for (const room of this.rooms.values()) {
      room.match?.void("SERVER_INTERRUPTED");
      this.close(room);
    }
  }
}
