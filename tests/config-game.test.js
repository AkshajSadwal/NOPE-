import { expect, it } from "vitest";
import { Match } from "../backend/game/match.js";
import { Rooms } from "../backend/game/rooms.js";
import { makeCatalog } from "../backend/game/categories.js";
import { defaults } from "../backend/game/settings.js";
import { eventIds } from "../shared/game-config.js";
import { makeClock } from "./helpers/clock.js";

const settings = { ...defaults, ordinaryEvents: false, epicEvents: false, answerMode: "SELECT" };
const catalog = makeCatalog({ version: "test", categories: [{ id: "custom", title: "Custom", answers: [
  { text: "First", aliases: ["One"] }, "Second", "Third", "Fourth", "Fifth", "Sixth", "Seventh", "Eighth", "Ninth", "Tenth",
] }] });
const players = Array.from({ length: 4 }, (_, i) => ({ id: `u${i}`, key: `p${i}`, type: "guest", name: `Player ${i}`, connected: true }));

function game(overrides = {}, count = 4) {
  const clock = makeClock();
  const entries = [];
  const match = new Match({ id: "config-test", mode: "private", capacity: count, players: players.slice(0, count), catalog,
    clock, settings: { ...settings, ...overrides }, audit: (kind, data) => entries.push({ kind, data }), notify() {}, seed: "config-test" });
  match.start();
  const expire = () => clock.tick(match.deadline - clock.now());
  const open = () => { while (["EVENT_SELECTION", "EVENT_ANNOUNCEMENT", "PREDICT", "CATEGORY_VOTE"].includes(match.state)) expire(); };
  const pick = (i, text, seq = 1, roundId = match.round.id) => match.draft(`p${i}`, { roundId, seq, text, inputPhase: match.inputPhase });
  return { match, clock, entries, expire, open, pick };
}

it("loads fresh settings at roster lock and isolates snapshots from updates", async () => {
  const clock = makeClock();
  let current = { version: 1, answerMode: "TYPE", ordinaryEvents: false, epicEvents: false, enabledEventIds: [1], forcedEventId: null };
  const rooms = new Rooms({ clock, settings, catalog, audit() {}, publish() {}, readConfig: async () => current });
  const first = rooms.create("private", 2);
  const second = rooms.create("private", 2);
  for (const room of [first, second]) for (const player of players.slice(0, 2)) room.join(player);
  await first.startPrivate(players[0].id);
  current = { version: 2, answerMode: "SELECT", ordinaryEvents: true, epicEvents: true, enabledEventIds: [16], forcedEventId: null };
  await second.startPrivate(players[0].id);
  expect(first.match.settings).toMatchObject({ configVersion: 1, answerMode: "TYPE", ordinaryEvents: false, epicEvents: false, enabledEventIds: [1] });
  expect(second.match.settings).toMatchObject({ configVersion: 2, answerMode: "SELECT", ordinaryEvents: true, epicEvents: true, enabledEventIds: [16] });
  current.enabledEventIds.push(6);
  expect(second.match.settings.enabledEventIds).toEqual([16]);
});

it("uses stable server choices, preserves the saved draft, and scores a selection like typed input", () => {
  const { match, expire, open, pick } = game();
  open();
  const choices = match.view("p0").round.choices;
  expect(choices).toEqual(match.round.category.answers.map(({ text }) => text));
  const [a, b] = choices.filter((text) => !match.round.ai.some((answer) => answer.text === text));
  expect(pick(0, a)).toEqual({ seq: 1, validation: "VALID" });
  expect(pick(0, b, 2)).toEqual({ seq: 2, validation: "VALID" });
  expect(pick(0, "invented", 3)).toEqual({ error: "INVALID_SELECTION" });
  expect(pick(0, a, 1)).toEqual({ error: "STALE_DRAFT" });
  expect(pick(0, a, 3, "obsolete")).toEqual({ error: "INPUT_CLOSED" });
  expect(match.assist("p0", match.round.id)).toEqual({ error: "ASSIST_DISABLED" });
  expect(match.view("p0").round).toMatchObject({ inputMode: "SELECT", own: { seq: 2, text: b }, choices, assistEnabled: false });
  pick(1, b); pick(2, a);
  expire();
  expect(pick(0, a, 3)).toEqual({ error: "INPUT_CLOSED" });
  expect(match.view("p0").round.results).toEqual(expect.arrayContaining([
    expect.objectContaining({ key: "p0", reason: "ANSWER_COLLISION" }), expect.objectContaining({ key: "p1", reason: "ANSWER_COLLISION" }),
    expect.objectContaining({ key: "p2", reason: undefined }),
  ]));
});

it("forces Trust Issues once and removes choices and validation only for its round", () => {
  const { match, open, expire, pick, entries } = game({ ordinaryEvents: true, forcedEventId: 16, enabledEventIds: [13, 16] });
  open();
  const { round } = match.view("p0");
  expect(round).toMatchObject({ inputMode: "TYPE", event: { id: 16 }, assistEnabled: false });
  expect(round).not.toHaveProperty("choices");
  const [a, b] = match.round.category.answers.filter((answer) => !match.round.ai.includes(answer));
  expect(pick(0, a.text)).toEqual({ seq: 1, validation: null });
  expect(pick(1, b.text)).toEqual({ seq: 1, validation: null });
  expect(pick(2, "invented")).toEqual({ seq: 1, validation: null });
  expect(match.view("p0").round.own.validation).toBeNull();
  expect(match.assist("p0", round.id)).toEqual({ error: "ASSIST_DISABLED" });
  expire();
  expect(match.view("p2").round.results.find(({ key }) => key === "p2").reason).toBe("INVALID_ANSWER");
  expect(entries.find(({ kind }) => kind === "round").data.forcedEvent).toEqual({ id: 16, activated: true, reason: null });
  match.rng = () => 0;
  expire(); open();
  expect(match.view("p0").round).toMatchObject({ inputMode: "SELECT", event: { id: 13 }, choices: expect.any(Array) });
  expect(match.settings.answerMode).toBe("SELECT");
  expect(match.forcedEventRound).toBe(1);
});

it("applies the global and per-event gates, and retries an infeasible event on the next round", () => {
  expect(game({ forcedEventId: 16 }).match.round.event).toBeUndefined();
  expect(game({ ordinaryEvents: true, forcedEventId: 16, enabledEventIds: [] }).match.round.event).toBeUndefined();
  const { match, open, pick, expire } = game({ ordinaryEvents: true, forcedEventId: 1, enabledEventIds: [1, 13] });
  expect(match.round.forced).toEqual({ id: 1, activated: false, reason: "NO_FEASIBLE_REVIVAL" });
  expect(match.round.event.id).toBe(13);
  expect(match.forcedEventRound).toBeNull();
  open();
  const safe = match.round.category.answers.filter((answer) => !match.round.ai.includes(answer));
  for (let i = 0; i < 3; i++) pick(i, safe[i].text);
  expire(); expire();
  expect(match.round.event?.id).toBe(1);
  expect(match.round.forced.activated).toBe(true);
  open();
  expect(match.view("p0").round.choices.length).toBe(match.round.category.count);
});

it.each(eventIds.filter((id) => id !== 1 && id !== 16))("opens SELECT input for ordinary event %i", (id) => {
  const { match, open, pick } = game({ ordinaryEvents: true, forcedEventId: id });
  expect(match.round.event?.id).toBe(id);
  open();
  const { round } = match.view("p0");
  expect(round.choices).toHaveLength(round.category.count);
  expect(pick(0, round.choices[0])).toMatchObject({ validation: "VALID" });
});
