import { describe, expect, it } from "vitest";
import source from "../backend/data/sample.json" with { type: "json" };
import { bounds, categoryPair, makeCatalog, planCategory } from "../backend/game/categories.js";
import { events, voteWinner } from "../backend/game/events.js";
import { Match } from "../backend/game/match.js";
import { Lobby, Rooms } from "../backend/game/rooms.js";
import { announcementTimeline, selectionTimeline } from "../backend/game/presentation.js";
import { defaults } from "../backend/game/settings.js";
import { loadVoices } from "../backend/server/voices.js";
import { orbitalCards, orbitMotion, visibleDescription } from "../frontend/lib/round-presentation.js";
import { makeClock } from "./helpers/clock.js";

const identities = Array.from({ length: 24 }, (_, i) => ({ id: String(i), key: "p" + i, name: "Player " + i, type: "guest", connected: true }));
const settings = { ...defaults, epicEvents: false, ordinaryEvents: false, revealMs: 1000, specialMs: 800,
  eventMaterializeMs: 10, eventAccelerateMs: 15, eventSearchMs: 100, eventLockMs: 20, eventRevealMs: 10 };
const catalog = makeCatalog(source);

function game(event, players = 2, configure = () => {}, customCatalog = catalog, autoAdvance = true) {
  const clock = makeClock();
  const notes = [];
  const match = new Match({ id: "match", mode: "private", capacity: players, players: identities.slice(0, players),
    catalog: customCatalog, settings: event ? { ...settings, ordinaryEvents: true } : settings,
    clock, audit: (action, data) => notes.push({ action, data }), notify: () => {},
    seed: "deterministic", forcedEvent: event });
  configure(match);
  match.start();
  const expire = () => clock.tick(match.deadline - clock.now());
  if (autoAdvance) {
    if (match.state === "EVENT_SELECTION") expire();
    if (match.state === "EVENT_ANNOUNCEMENT") expire();
  }
  const draft = (i, text, seq = 1) => match.draft("p" + i, { roundId: match.round.id, seq, text, inputPhase: match.inputPhase });
  const ballot = (i, value) => match.ballot("p" + i, { roundId: match.round.id, stage: match.state, value });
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

it("sequences the event voice, normal input and one shared elimination voice on the server clock", () => {
  const voices = loadVoices(events);
  const { match, clock, expire } = game(13, 2, (match) => {
    match.settings = { ...match.settings, voices };
  }, catalog, false);
  expire();
  const intro = match.view("p0").round.announcement.audio;
  expect(match.state).toBe("EVENT_ANNOUNCEMENT");
  expect(match.deadline).toBe(intro.startedAt + intro.durationMs + 2000);
  expect(match.view("p1").round.announcement.audio).toEqual(intro);
  expire();
  expect(match.state).toBe("INPUT");
  expect(match.deadline - clock.now()).toBe(settings.answerMs.normal);
  expire();
  const elimination = match.view("p0").round.eliminationAudio;
  expect(match.state).toBe("REVEAL");
  expect(elimination.url).toBe("/voices/elimination-3.mp3");
  expect(match.view("p1").round.eliminationAudio).toEqual(elimination);
  expect(match.deadline).toBe(elimination.startedAt + elimination.durationMs + 2000);
  match.commitRound();
  expect(match.view("p0").round.eliminationAudio).toEqual(elimination);
  expire();
  expect(match.state).toBe("FINISHED");
  expect(match.view("p0").round.eliminationAudio).toBeNull();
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
  it("opens 30s Normal, 25s Hard, and 20s regular and early Brutal input windows", () => {
    for (const [number, previous, phase, duration] of [
      [1, null, "normal", 30_000], [4, null, "hard", 25_000], [7, null, "brutal", 20_000], [2, 4, "brutal", 20_000],
    ]) {
      const { match, clock } = game(null, 2, (match) => {
        match.number = number - 1;
        match.previous = previous;
      });
      expect(match.round.phase).toBe(phase);
      expect(match.deadline - clock.now()).toBe(duration);
    }
    for (const [id, duration] of [[7, 30_000], [8, 20_000]]) {
      const { match, clock } = game(id, 2, (match) => { match.number = 3; });
      expect(match.deadline - clock.now()).toBe(duration);
    }
  });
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
  it("shares a deterministic selection timeline and hides round details until the announcement", () => {
    const { match, clock, expire } = game(7, 2, (match) => {
      match.settings = { ...defaults, ordinaryEvents: true, epicEvents: false, voices: loadVoices(events) };
    }, catalog, false);
    const first = match.view("p0").round;
    const selection = first.selection;
    expect(selection.candidates).toContain(selection.selectedId);
    expect(selection.selectedId).toBe(7);
    expect(selection.audio).toEqual({ url: "/voices/event-spin-electric-warp-6s.mp3", durationMs: 6000,
      startedAt: selection.startedAt, endsAt: selection.endsAt });
    expect(selection.revealAt - selection.startedAt).toBe(4825);
    expect(match.view("p1").round.selection).toEqual(selection);
    expect(first).toMatchObject({ event: null, category: null, canInput: false });
    clock.tick(selection.endsAt - clock.now() - 1);
    expect(match.view("p0").round.selection).toEqual(selection);
    expect(match.round.started).toBeUndefined();
    expire();
    expect(match.state).toBe("EVENT_ANNOUNCEMENT");
    expect(match.view("p0").round.selection).toBeNull();
    expect(match.view("p0").round.announcement.audio.startedAt).toBe(selection.endsAt);
    expect(match.view("p0").round.announcement.title).toBe(events[6].title);
    expire();
    expect(match.state).toBe("INPUT");
    expect(match.deadline - clock.now()).toBe(settings.answerMs.normal + 5000);
  });

  it("orbits three ways, locks the chosen card, and gives a reconnect the same positions", () => {
    const selection = selectionTimeline(100, events.map(({ id }) => id), 24, 41_876, defaults);
    expect([selection.accelerateAt, selection.searchAt, selection.lockAt, selection.revealAt, selection.endsAt])
      .toEqual([600, 2325, 4375, 4925, 6100]);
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

  it("resumes the same announcement on reconnect and starts special phases after the full reading period", () => {
    for (const [eventId, special] of [[12, "PREDICT"], [20, "CATEGORY_VOTE"]]) {
      const { match, clock, expire, draft } = game(eventId, 2, () => {}, catalog, false);
      expire();
      const timeline = match.view("p0").round.announcement;
      expect(timeline.description).toBe(events[eventId - 1].description);
      expect(timeline.descriptionAt - timeline.titleFinishedAt).toBe(1000);
      expect(visibleDescription(timeline, timeline.descriptionAt - 1)).toBe("");
      expect(visibleDescription(timeline, timeline.descriptionAt).trim()).toBe(timeline.description.split(/\s+/u)[0]);
      clock.tick(timeline.fullTextAt - clock.now());
      expect(visibleDescription(timeline, clock.now())).toBe(timeline.description);
      expect(match.view("p0").round.announcement).toEqual(timeline);
      expect(match.view("p0").round.ai).toBeNull();
      expect(draft(0, "Monday").error).toBe("INPUT_CLOSED");
      clock.tick(timeline.readingMs - 1);
      expect(match.state).toBe("EVENT_ANNOUNCEMENT");
      clock.tick(1);
      expect(match.state).toBe(special);
      expire();
      expect(match.state).toBe("INPUT");
      expect(match.deadline - clock.now()).toBe(30_000);
    }
    for (const [words, reading] of [[19, 3000], [20, 4000], [35, 5000]]) {
      const timeline = announcementTimeline(0, { title: "Event", description: Array(words).fill("word!").join(" ") }, settings);
      expect(timeline.fullTextAt - timeline.descriptionAt).toBe((words - 1) * settings.wordMs);
      expect(timeline.endsAt - timeline.fullTextAt).toBe(reading);
    }
  });
  it("selects an enabled feasible event on each standard round without a lottery", () => {
    const { match, draft, expire } = game(null, 3, (match) => {
      match.settings = { ...match.settings, ordinaryEvents: true, enabledEventIds: [13] };
    });
    for (let round = 1; round <= 4; round++) {
      expect(match.round.event?.id).toBe(13);
      expect(match.round.selection.candidates).toEqual([13]);
      if (round === 4) break;
      for (let index = 0; index < 3; index++) draft(index, match.round.category.answers[index].text);
      expire();
      expire();
      expire();
      expire();
    }
    for (const enabled of [false, true]) {
      const result = game(null, 2, (match) => {
        match.settings = { ...match.settings, ordinaryEvents: enabled, enabledEventIds: [] };
      });
      expect(result.match.state).toBe("INPUT");
      expect(result.match.round.selection).toBeUndefined();
    }
  });

  it("preflights and activates every defined event under eligible conditions", () => {
    expect(events.map(({ id }) => id)).toEqual(Array.from({ length: 24 }, (_, i) => i + 1));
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
    expect(match.view("p2").roster.filter(({ alive }) => alive).map(({ key }) => key)).toEqual(["p0", "p1"]);
    expect(match.view("p2").round).toMatchObject({ canVote: true, targets: ["p0", "p1"], results: null, ai: null });
    expect(ballot(0, "p1").error).toBe("INVALID_BALLOT");
    ballot(2, "p0");
    ballot(3, "p1");
    ballot(4, "p1");
    expire();
    expect(match.round.params.fateTarget).toBe("p1");
    expect(match.view("p0").round.results.find(({ key }) => key === "p1").reason).toBe("TWISTED_FATE");
    expect(voteWinner(["a", "b"], new Map(), () => 0.99).winner).toBe("b");
    expect(voteWinner(["a", "b", "c"], new Map([[1, "a"], [2, "b"]]), () => 0.99).winner).toBe("b");
  });

  it("does not eliminate a random survivor when every Twisted Fate voter forfeits", () => {
    const { match, draft, ballot, expire } = game(18);
    draft(0, match.round.category.answers.find((answer) => !match.round.ai.includes(answer)).text);
    expire();
    expect(match.state).toBe("FATE_VOTE");
    expect(ballot(1, "p0")).toEqual({ ok: true });
    match.forfeit("p1");
    expire();
    expect(match.view("p0").round.fateTarget).toBeUndefined();
    expire();
    expect(match.result).toMatchObject({ kind: "WIN", keys: ["p0"] });
  });

  it.each(["voters", "survivors"])("skips the Twisted Fate vote with no initial %s", (missing) => {
    const { match, draft, expire } = game(18);
    if (missing === "voters") {
      const [a, b] = match.round.category.answers.filter((answer) => !match.round.ai.includes(answer));
      draft(0, a.text);
      draft(1, b.text);
    }
    expire();
    expect(match.state).toBe("REVEAL");
    expect(match.view("p0").round.fateTarget).toBeUndefined();
    expect(match.players.every(({ alive }) => alive === (missing === "voters"))).toBe(true);
  });

  it("ignores a disconnected ballot and randomly chooses an eligible survivor when no votes count", () => {
    const { match, draft, ballot, expire } = game(18, 3);
    const [a, b] = match.round.category.answers.filter((answer) => !match.round.ai.includes(answer));
    draft(0, a.text);
    draft(1, b.text);
    expire();
    expect(ballot(2, "p0")).toEqual({ ok: true });
    match.players[2].connected = false;
    match.rng = () => 0.99;
    expire();
    expect(match.view("p0").round.fateTarget).toBe("p1");
    expect(match.round.params.fateTotals).toEqual({ p0: 0, p1: 0 });
  });

  it("allows Twisted Fate to eliminate the last survivor after AI immunity saves them from the AI", () => {
    const { match, draft, ballot, expire, notes } = game(18, 3, (match) => {
      match.players[0].aiImmunityRound = 1;
      match.players[2].alive = false;
    });
    draft(0, match.round.ai[0].text);
    expire();
    expect(match.state).toBe("FATE_VOTE");
    expect(match.view("p1").round.targets).toEqual(["p0"]);
    expect(match.view("p2").round.canVote).toBe(false);
    expect(ballot(2, "p0").error).toBe("INVALID_BALLOT");
    expect(match.view("p0").roster[0]).toMatchObject({ alive: true, aiImmunity: true });
    expect(ballot(1, "p0")).toEqual({ ok: true });
    const voteTimeout = match.timer.callback;
    expire();
    voteTimeout();
    expect(match.view("p0").round.results[0]).toMatchObject({ key: "p0", aiImmunityUsed: true, reason: "TWISTED_FATE" });
    expect(match.view("p0").roster[0].aiImmunity).toBeUndefined();
    expect(notes.filter(({ action }) => action === "round")).toHaveLength(1);
    expire();
    expect(match.result).toMatchObject({ kind: "DRAW", keys: ["p0", "p1"] });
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
