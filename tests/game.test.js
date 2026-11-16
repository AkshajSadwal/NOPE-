import { describe, expect, it } from "vitest";
import source from "../data/sample.json" with { type: "json" };
import { bounds, categoryPair, makeCatalog, planCategory } from "../game/categories.js";
import { events, eventSchedule, voteWinner } from "../game/events.js";
import { Match } from "../game/match.js";
import { Lobby, Rooms } from "../game/rooms.js";
import { defaults } from "../game/settings.js";

const identities = Array.from({ length: 24 }, (_, i) => ({ id: String(i), key: "p" + i, name: "Player " + i, type: "guest", connected: true }));
const settings = { ...defaults, ordinaryEvents: false, revealMs: 1000, introMs: 100, specialMs: 800 };
const catalog = makeCatalog(source);

function makeClock() {
  let now = 10_000;
  const timers = new Set();
  return {
    now: () => now,
    set(callback, delay) { const timer = { callback, due: now + delay }; timers.add(timer); return timer; },
    clear(timer) { timers.delete(timer); },
    tick(ms) {
      const until = now + ms;
      for (;;) {
        const next = [...timers].sort((a, b) => a.due - b.due)[0];
        if (!next || next.due > until) break;
        timers.delete(next);
        now = next.due;
        next.callback();
      }
      now = until;
    },
  };
}

function game(event, players = 2, configure = () => {}, customCatalog = catalog) {
  const clock = makeClock();
  const notes = [];
  const match = new Match({ id: "match", mode: "private", capacity: players, players: identities.slice(0, players),
    catalog: customCatalog, settings, clock, audit: (action, data) => notes.push({ action, data }), notify: () => {},
    seed: "deterministic", forcedEvent: event });
  configure(match);
  match.start();
  if (match.state === "EVENT") clock.tick(settings.introMs);
  const draft = (i, text, seq = 1) => match.draft("p" + i, { roundId: match.round.id, seq, text });
  const ballot = (i, value) => match.ballot("p" + i, { roundId: match.round.id, stage: match.state, value });
  const expire = () => clock.tick(match.deadline - clock.now());
  return { match, clock, notes, draft, ballot, expire };
}

describe("categories and progression", () => {
  it("has integer bounds and changes phase only when arithmetic fails", () => {
    expect(bounds("normal", 10, null)).toEqual({ min: 20, max: 34 });
    expect(bounds("hard", 9, null).max).toBe(22);
    expect(bounds("brutal", 9, 13).max).toBe(12);
    const input = { catalog, number: 2, previous: 4, earlyBrutal: false, used: new Set() };
    expect(planCategory(input, 2, settings, () => 0)).toMatchObject({ phase: "brutal", earlyBrutal: true, category: { count: 2 } });
    const empty = makeCatalog({ version: "empty", categories: [] }, { numericFallback: false });
    expect(planCategory({ ...input, previous: null, catalog: empty }, 20, settings, () => 0)).toEqual({ error: "CONTENT_UNAVAILABLE" });
    expect(planCategory({ ...input, previous: null }, 20, settings, () => 0).category.count).toBeGreaterThanOrEqual(40);
    expect(planCategory({ ...input, previous: 8, number: 8 }, 4, { ...settings, brutalCount: "max" }, () => 0).category.count).toBe(6);
  });

  it("canonicalizes input and refuses ambiguous aliases", () => {
    const months = catalog.eligible({ min: 12, max: 12 }, new Set()).find(({ id }) => id === "months");
    expect(months.index.get("oct")).toBe(months.index.get("october"));
    expect(() => makeCatalog({ version: "test", categories: [
      { id: "bad", title: "Bad", answers: ["Go", { text: "Stop", aliases: ["ＧＯ"] }] },
    ] })).toThrow(/duplicate/i);
  });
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
    expect(first.match.state).toBe("INPUT");
    expect(second.match.state).toBe("INPUT");
    expect(rooms.members.get("20").match.state).toBe("INPUT");
    expect(rooms.preferred.size).toBe(0);
    expect(rooms.standby.size).toBe(0);
  });
});

describe("authoritative rounds", () => {
  it("takes the latest accepted draft, explains collisions, and names the sole survivor", () => {
    const { match, draft, expire, notes } = game(null, 4);
    const safe = match.round.category.answers.filter((answer) => !match.round.ai.includes(answer));
    expect(draft(0, "\u3000" + safe[0].text.toUpperCase() + " ").validation).toBe("VALID");
    draft(1, safe[0].text);
    draft(2, safe[1].text);
    draft(2, "", 2);
    expect(draft(2, safe[1].text, 1).error).toBe("STALE_DRAFT");
    draft(3, safe[1].text);
    expire();
    expect(match.round.rows.map(({ reason }) => reason)).toEqual(["ANSWER_COLLISION", "ANSWER_COLLISION", "EMPTY_ANSWER", undefined]);
    expire();
    expect(match.result).toMatchObject({ kind: "WIN", keys: ["p3"] });
    expect(notes.filter(({ action }) => action === "round")).toHaveLength(1);
  });

  it("draws only among this round's entrants and keeps AI hidden until reveal", () => {
    const { match, expire } = game(null, 3, (match) => { match.players[2].alive = false; });
    expect(match.view("p0").round.ai).toBeNull();
    expire();
    expire();
    expect(match.result).toMatchObject({ kind: "DRAW", keys: ["p0", "p1"] });
  });

  it("fixes a private assist subset and enforces it even against canonical valid answers", () => {
    const { match, draft, expire } = game(null);
    const id = match.round.id;
    draft(0, "unfinished draft");
    match.assist("p0", id);
    const subset = match.view("p0").round.assist;
    expect(match.view("p0").round.own).toMatchObject({ text: "", validation: "ANSWER_ASSIST_NOT_PERMITTED" });
    expect(subset).toHaveLength(Math.ceil(match.round.category.count / 2));
    expect(match.view("p1").round.assist).toBeNull();
    match.assist("p0", id);
    expect(match.view("p0").round.assist).toEqual(subset);
    const other = match.round.category.answers.find(({ text }) => !subset.includes(text));
    expect(draft(0, other.text, 2).validation).toBe("ANSWER_ASSIST_NOT_PERMITTED");
    expire();
    expect(match.round.rows[0].reason).toBe("ANSWER_ASSIST_NOT_PERMITTED");
  });
});

describe("ordinary events", () => {
  it("schedules one guaranteed slot and independently evaluates the other two", () => {
    const rolls = [0.45, 0.24, 0.25];
    expect(eventSchedule(() => rolls.shift())).toEqual([
      { slot: "chance", active: true, roll: 0.24 },
      { slot: "guaranteed", active: true, roll: null },
      { slot: "chance", active: false, roll: 0.25 },
    ]);
  });

  it("preflights and activates every defined event under eligible conditions", () => {
    expect(events.map(({ id }) => id)).toEqual(Array.from({ length: 22 }, (_, i) => i + 1));
    for (const { id } of events) {
      const { match, expire } = game(id, 5, (match) => { match.players[4].alive = false; });
      expect(match.round.event?.id, "event " + id).toBe(id);
      if (id === 12 || id === 20) expire();
      const { ai, category, params } = match.round;
      expect(ai.every((answer) => category.answers.includes(answer))).toBe(true);
      if (id === 1) expect(match.round.entrants).toHaveLength(5);
      if (id === 4) expect(category.count - params.baseCount).toBeGreaterThanOrEqual(2);
      if (id === 5) expect(params.baseCount - category.count).toBe(Math.ceil(params.baseCount / 10));
      if (id === 9) expect(new Set(ai).size).toBe(2);
      if (id === 10) expect(ai).not.toContain(params.leak);
      if (id === 13 || id === 15) expect(ai).toHaveLength(0);
      if (id === 19) expect(Object.entries(params.spy).every(([a, b]) => a !== b)).toBe(true);
      if (id === 22) expect(params.exclusions).toHaveLength(2);
      expire();
      if (id === 6 || id === 17) expire();
      expect(match.round.rows).toHaveLength(id === 1 ? 5 : 4);
    }
  });

  it("enforces split cutoffs and hides results until the final deadline", () => {
    const { match, expire, draft, clock } = game(6);
    const role = Number(match.round.params.role.slice(1));
    const other = 1 - role;
    expire();
    expect(match.state).toBe("CURSED");
    expect(match.deadline - clock.now()).toBe(6700);
    expect(draft(other, "no").error).toBe("INPUT_CLOSED");
    expect(draft(role, "no").seq).toBe(1);
    expect(match.view("p" + role).round.results).toBeNull();
    expire();
    expect(match.state).toBe("REVEAL");
    const thief = game(17);
    thief.expire();
    expect(thief.match.state).toBe("LOCKED");
    expect(thief.draft(0, "no").error).toBe("INPUT_CLOSED");
    expect(thief.match.deadline - thief.clock.now()).toBe(2000);
  });

  it("disables Trust Issues assist and live correctness on the server", () => {
    const { match, draft } = game(16);
    expect(match.assist("p0", match.round.id)).toEqual({ error: "ASSIST_DISABLED" });
    expect(draft(0, match.round.category.answers[0].text).validation).toBeNull();
    expect(match.view("p0").round.own.validation).toBeNull();
  });

  it("protects tied valid gamblers, copies only valid parrots, and refuses invalid lottery rescue", () => {
    const gambler = game(12);
    const { round } = gambler.match;
    expect(gambler.match.view("p0").round.category).toBeNull();
    gambler.ballot(0, round.category.count - 1);
    gambler.ballot(1, round.category.count + 1);
    gambler.expire();
    expect(round.params.jackpots).toEqual(["p0", "p1"]);
    gambler.draft(0, round.ai[0].text);
    gambler.expire();
    expect(round.rows[0]).toMatchObject({ saved: true });
    expect(round.rows[1].reason).toBe("EMPTY_ANSWER");
    const parrot = game(15);
    parrot.draft(1, parrot.match.round.category.answers[0].text);
    parrot.expire();
    expect(parrot.match.round.params.copySource).toBe("p1");
    const lottery = game(21);
    lottery.expire();
    lottery.expire();
    expect(lottery.match.result.kind).toBe("DRAW");
  });

  it("takes the highest Twisted Fate ballot total and breaks zero-vote ties among eligible survivors", () => {
    const { match, draft, ballot, expire } = game(18, 5);
    const picks = match.round.category.answers.filter((answer) => !match.round.ai.includes(answer));
    draft(0, picks[0].text);
    draft(1, picks[1].text);
    expire();
    expect(match.state).toBe("FATE_VOTE");
    expect(ballot(0, "p1").error).toBe("INVALID_BALLOT");
    ballot(2, "p0");
    ballot(3, "p1");
    ballot(4, "p1");
    expire();
    expect(match.round.params.fateTarget).toBe("p1");
    expect(voteWinner(["a", "b"], new Map(), () => 0.99).winner).toBe("b");
  });

  it("prefers equal answers for category votes, then closest counts and the smaller tied option", () => {
    expect(categoryPair([{ count: 3 }, { count: 4 }, { count: 4 }], () => 0).map(({ count }) => count)).toEqual([4, 4]);
    const customCatalog = makeCatalog({ version: "test", categories: [
      { id: "four", title: "Four", answers: ["a", "b", "c", "d"] },
      { id: "five", title: "Five", answers: ["e", "f", "g", "h", "i"] },
    ] }, { numericFallback: false });
    const { match, expire } = game(20, 2, () => {}, customCatalog);
    expect(match.state).toBe("CATEGORY_VOTE");
    expect(match.view("p0").round.event.description).not.toContain("equally sized");
    expire();
    expect(match.round.category.count).toBe(4);
    expect(match.round.params.notice).toContain("fewer valid answers");
  });
});
