import { describe, expect, it } from "vitest";
import source from "../backend/data/sample.json" with { type: "json" };
import { categoryPair, makeCatalog } from "../backend/game/categories.js";
import { events } from "../shared/v2-rules.js";
import { Lobby, Rooms } from "../backend/game/rooms.js";
import { selectionTimeline } from "../backend/game/presentation.js";
import { defaults } from "../backend/game/settings.js";
import { orbitalCards, orbitMotion } from "../frontend/lib/round-presentation.js";
import { makeClock } from "./helpers/clock.js";

const identities = Array.from({ length: 24 }, (_, i) => ({ id: String(i), key: "p" + i, name: "Player " + i, type: "guest", connected: true }));
const settings = { ...defaults, epicEvents: false, ordinaryEvents: false, revealMs: 1000, specialMs: 800 };
const catalog = makeCatalog(source);

it("canonicalizes input and refuses ambiguous aliases", () => {
    const months = catalog.eligible({ min: 12, max: 12 }, new Set()).find(({ id }) => id === "months");
    expect(months.index.get("oct")).toBe(months.index.get("october"));
    expect(() => makeCatalog({ version: "test", categories: [
      { id: "bad", title: "Bad", answers: ["Go", { text: "Stop", aliases: ["ＧＯ"] }] },
    ] })).toThrow(/duplicate/i);
  });

it("orbits three ways, locks the chosen card, and gives a reconnect the same positions", () => {
    const selection = selectionTimeline(100, events.map(({ id }) => id), 37, 41_876, defaults);
    expect([selection.accelerateAt, selection.searchAt, selection.lockAt, selection.revealAt, selection.endsAt])
      .toEqual([600, 2330, 4375, 4925, 6100]);
    const cards = orbitalCards(selection);
    expect(cards).toHaveLength(24);
    for (const ring of [0, 1, 2]) {
      const members = cards.filter((card) => card.ring === ring);
      expect(members).toHaveLength(8);
      expect(members[1].angle - members[0].angle).toBeCloseTo(Math.PI / 4);
    }
    const chosen = cards.find(({ id }) => id === selection.selectedId);
    const angleAt = (card, time) => card.angle + orbitMotion(selection, time).travel * card.speed;
    const [inner, middle, outer] = cards.map((card) => angleAt(card, 2000) - angleAt(card, 1800));
    expect(inner).toBeLessThan(outer);
    expect(outer).toBeLessThan(0);
    expect(middle).toBeGreaterThan(0);
    expect(Math.abs(inner)).toBeGreaterThan(middle);
    expect(middle).toBeGreaterThan(Math.abs(outer));
    expect(orbitMotion(selection, selection.startedAt).speed).toBeCloseTo(0.1);
    expect(orbitMotion(selection, selection.lockAt).speed).toBe(1);
    expect(orbitMotion(selection, selection.revealAt).speed).toBe(0);
    for (const time of [selection.accelerateAt, selection.searchAt, selection.lockAt, selection.revealAt]) {
      expect(orbitMotion(selection, time - 1).speed).toBeCloseTo(orbitMotion(selection, time + 1).speed, 4);
    }
    expect(Math.cos(angleAt(chosen, selection.revealAt))).toBeCloseTo(1);
    expect(angleAt(chosen, selection.revealAt)).toBe(angleAt(chosen, selection.endsAt));
    expect(orbitalCards(JSON.parse(JSON.stringify(selection)))).toEqual(cards);
    const single = orbitalCards({ ...selection, candidates: [5] });
    expect(single).toHaveLength(1);
    expect(angleAt(single[0], selection.endsAt)).toBeTypeOf("number");
  });


it("prefers equal answers for category votes, then closest counts and the smaller tied option", () => {
    expect(categoryPair([{ count: 3 }, { count: 4 }, { count: 4 }], () => 0).map(({ count }) => count)).toEqual([4, 4]);
});

describe("public lobby races", () => {
  function lobby() {
    const clock = makeClock();
    let starts = 0;
    const room = new Lobby({ mode: "public", capacity: 10, clock, settings, audit: () => {}, onChange: () => {},
      onStart: () => { starts++; room.match = true; } });
    return { clock, room, starts: () => starts };
  }

  it("preserves votes and never resumes a canceled countdown", () => {
    const { room, clock, starts } = lobby();
    for (const user of identities.slice(0, 8)) room.join(user);
    for (let i = 0; i < 6; i++) room.vote(String(i), true);
    expect(room.status).toBe("COUNTDOWN_VOTE");
    expect(room.vote("6", true).error).toBe("VOTE_CLOSED");
    const stale = room.timer.callback;
    clock.tick(4300);
    room.leave("7");
    expect(room.yes).toBe(6);
    expect(room.status).toBe("COUNTDOWN_GRACE");
    stale();
    clock.tick(1999);
    expect(starts()).toBe(0);
    clock.tick(1);
    expect(room.deadline - clock.now()).toBe(5000);
    clock.tick(5000);
    stale();
    expect(starts()).toBe(1);
  });

  it("honors dilution and grace even when reaching ten", () => {
    const { room, clock } = lobby();
    for (const user of identities.slice(0, 5)) room.join(user);
    for (let i = 0; i < 4; i++) room.vote(String(i), true);
    room.join(identities[5]);
    expect(room.status).toBe("COUNTDOWN_GRACE");
    for (const user of identities.slice(6, 10)) room.join(user);
    expect(room.status).toBe("COUNTDOWN_GRACE");
    clock.tick(2000);
    expect(room.status).toBe("COUNTDOWN_FULL");
    expect(room.deadline - clock.now()).toBe(5000);
  });

  it("promotes a warm standby while two public matches run independently", () => {
    const clock = makeClock();
    const rooms = new Rooms({ clock, settings, catalog, audit: () => {}, publish: () => {} });
    const first = rooms.preferred;
    const second = rooms.standby;
    for (const player of identities.slice(0, 10)) rooms.join(player, { mode: "public" });
    expect(rooms.preferred).toBe(second);
    for (const player of identities.slice(10, 20)) rooms.join(player, { mode: "public" });
    rooms.join(identities[20], { mode: "create", capacity: 2 });
    rooms.join(identities[21], { mode: "private", code: rooms.members.get("20").code });
    rooms.members.get("20").startPrivate("20");
    clock.tick(5000);
    expect(first.match.state).toBe("BRIEFING");
    expect(second.match.state).toBe("BRIEFING");
    expect(rooms.members.get("20").match.state).toBe("FINAL_QUESTION");
    expect(rooms.preferred.size).toBe(0);
    expect(rooms.standby.size).toBe(0);
  });
});

describe("shareable lobby invitations", () => {
  const service = () => new Rooms({ clock: makeClock(), settings, catalog,
    audit: () => {}, publish: () => {} });

  it("gives public and private lobbies distinct eight-character codes", () => {
    const rooms = service();
    rooms.join(identities[0], { mode: "create", capacity: 3 });
    const privateRoom = rooms.members.get("0");
    const publicRoom = rooms.preferred;
    expect(privateRoom.code).toMatch(/^[A-F0-9]{8}$/u);
    expect(publicRoom.code).toMatch(/^[A-F0-9]{8}$/u);
    expect(publicRoom.code).not.toBe(privateRoom.code);
    expect(rooms.join(identities[1], { mode: "private", code: privateRoom.code })).toEqual({ ok: true });
    expect(rooms.members.get("1")).toBe(privateRoom);
    expect(rooms.join(identities[2], { mode: "private", code: publicRoom.code })).toEqual({ ok: true });
    expect(rooms.members.get("2")).toBe(publicRoom);
    expect(rooms.join(identities[3], { mode: "private", code: publicRoom.code })).toEqual({ ok: true });
    expect(rooms.members.get("3")).toBe(publicRoom);
    // The explicit public link mode must target the same waiting lobby.
    expect(rooms.join(identities[4], { mode: "public", code: publicRoom.code })).toEqual({ ok: true });
    expect(rooms.members.get("4")).toBe(publicRoom);
  });

  it("redirects stale public invites to a fresh queue, but keeps private invites closed", () => {
    const rooms = service();
    rooms.join(identities[0], { mode: "public" });
    const oldPublic = rooms.members.get("0");
    oldPublic.lock();
    expect(oldPublic.match).toBeDefined();
    expect(rooms.join(identities[1], { mode: "private", code: oldPublic.code })).toEqual({ ok: true });
    expect(rooms.members.get("1")).not.toBe(oldPublic);
    expect(rooms.members.get("1").mode).toBe("public");
    // A link to a public room already removed from memory must still queue.
    expect(rooms.join(identities[5], { mode: "public", code: "FFFFFFFF" })).toEqual({ ok: true });
    expect(rooms.members.get("5").mode).toBe("public");
    rooms.join(identities[2], { mode: "create", capacity: 2 });
    const lockedPrivate = rooms.members.get("2");
    rooms.join(identities[3], { mode: "private", code: lockedPrivate.code });
    lockedPrivate.startPrivate("2");
    expect(rooms.join(identities[4], { mode: "private", code: lockedPrivate.code })).toEqual({ error: "ROOM_CLOSED" });
  });

  it("refuses to silently switch users who already occupy another lobby", () => {
    const rooms = service();
    rooms.join(identities[0], { mode: "create", capacity: 2 });
    const first = rooms.members.get("0");
    const otherCode = rooms.preferred.code;
    expect(rooms.join(identities[0], { mode: "private", code: otherCode })).toEqual({ error: "ALREADY_IN_ROOM" });
    expect(rooms.members.get("0")).toBe(first);
    expect(rooms.join(identities[0], { mode: "private", code: first.code })).toEqual({ ok: true });
  });
});

describe("finished match navigation", () => {
  function roomService() {
    const clock = makeClock();
    const publications = [];
    const rooms = new Rooms({ clock, settings, catalog, audit: () => {},
      publish: (id, view) => publications.push({ id, view }) });
    return { rooms, clock, publications };
  }

  it("returns a finished private match to its original room, preserving code, capacity and host", () => {
    const { rooms, clock, publications } = roomService();
    expect(rooms.join(identities[0], { mode: "create", capacity: 6 })).toEqual({ ok: true });
    const privateRoom = rooms.members.get("0");
    const { id, code, host } = privateRoom;
    expect(rooms.join(identities[1], { mode: "private", code })).toEqual({ ok: true });
    expect(privateRoom.startPrivate("0")).toEqual({ ok: true });
    expect(rooms.returnToLobby("1", id)).toEqual({ error: "MATCH_NOT_FINISHED" });
    const firstMatch = privateRoom.match;
    firstMatch.finish("WIN", [host]);
    expect(privateRoom.cleanup).toBeDefined();
    expect(rooms.returnToLobby("1", id)).toEqual({ ok: true });
    expect(privateRoom).toMatchObject({ id, code, capacity: 6, host, status: "WAITING", match: null, cleanup: null });
    expect(privateRoom.roster.size).toBe(2);
    expect(rooms.members.get("0")).toBe(privateRoom);
    expect(rooms.members.get("1")).toBe(privateRoom);
    expect(publications.at(-1)).toMatchObject({ id: "1", view: { id, match: null, code } });

    // The old finished-match TTL must not shut down this reused private lobby.
    clock.tick(settings.completedTtl + 100);
    expect(rooms.rooms.get(id)).toBe(privateRoom);
    expect(rooms.returnToLobby("0", id)).toEqual({ error: "MATCH_NOT_FINISHED" });
    expect(privateRoom.startPrivate("0")).toEqual({ ok: true });
    expect(privateRoom.match).not.toBe(firstMatch);
    expect(privateRoom.match.id).not.toBe(firstMatch.id);
  });

  it("reassigns a departed private host when returning to the lobby", () => {
    const { rooms } = roomService();
    rooms.join(identities[0], { mode: "create", capacity: 3 });
    const privateRoom = rooms.members.get("0");
    rooms.join(identities[1], { mode: "private", code: privateRoom.code });
    privateRoom.startPrivate("0");
    rooms.leave("0", privateRoom.id);
    privateRoom.match.finish("WIN", [privateRoom.roster.get("1").key]);
    expect(rooms.returnToLobby("1", privateRoom.id)).toEqual({ ok: true });
    expect(privateRoom.host).toBe(privateRoom.roster.get("1").key);
    expect(privateRoom.roster.size).toBe(1);
  });

  it("starts lobby reconnection grace for players offline when the match ends", () => {
    const { rooms, clock } = roomService();
    rooms.join(identities[0], { mode: "create", capacity: 3 });
    const privateRoom = rooms.members.get("0");
    rooms.join(identities[1], { mode: "private", code: privateRoom.code });
    privateRoom.startPrivate("0");
    rooms.connection("1", false);
    privateRoom.match.finish("WIN", [privateRoom.roster.get("0").key]);
    expect(rooms.returnToLobby("0", privateRoom.id)).toEqual({ ok: true });
    expect(privateRoom.roster.get("1").disconnectTimer).toBeDefined();
    clock.tick(settings.reconnectMs);
    expect(privateRoom.roster.has("1")).toBe(false);
    expect(rooms.members.has("1")).toBe(false);
    expect(privateRoom.roster.has("0")).toBe(true);
  });

  it("queues a public player into a fresh lobby without moving other finished-match players", () => {
    const { rooms, publications } = roomService();
    rooms.join(identities[0], { mode: "public" });
    rooms.join(identities[1], { mode: "public" });
    const finishedRoom = rooms.members.get("0");
    expect(rooms.requeue("0", finishedRoom.id, identities[0])).toEqual({ error: "MATCH_NOT_FINISHED" });
    finishedRoom.lock();
    finishedRoom.match.finish("DRAW", finishedRoom.match.players.map(({ key }) => key));
    expect(rooms.returnToLobby("0", finishedRoom.id)).toEqual({ error: "PRIVATE_ROOM_ONLY" });
    expect(rooms.requeue("0", finishedRoom.id, identities[0])).toEqual({ ok: true });
    const freshRoom = rooms.members.get("0");
    expect(freshRoom).not.toBe(finishedRoom);
    expect(freshRoom.mode).toBe("public");
    expect(freshRoom.match).toBeUndefined();
    expect(finishedRoom.roster.has("0")).toBe(false);
    expect(finishedRoom.roster.has("1")).toBe(true);
    expect(rooms.members.get("1")).toBe(finishedRoom);
    expect(publications.at(-1)).toMatchObject({ id: "0", view: { id: freshRoom.id, match: null } });
    expect(rooms.requeue("0", finishedRoom.id, identities[0])).toEqual({ error: "STALE_ROOM" });
    rooms.join(identities[2], { mode: "public" });
    expect(rooms.members.get("2")).toBe(freshRoom);
  });
});
