import { expect, it } from "vitest";
import { makeCatalog } from "../backend/game/categories.js";
import { resolveEpicRound } from "../backend/game/epic.js";
import { Match } from "../backend/game/match.js";
import { seeded } from "../backend/game/random.js";
import { defaults } from "../backend/game/settings.js";
import { epicCoinPose } from "../frontend/lib/epic-presentation.js";
import { makeClock } from "./helpers/clock.js";

const seed = (condition) => {
  for (let i = 0; i < 10_000; i++) {
    const value = `epic-test-${i}`;
    if (condition(seeded(value + ":epic")())) return value;
  }
  throw new Error("Missing Epic test seed");
};
const epicSeed = seed((roll) => roll > 0.048 && roll < 0.05);
const catalog = makeCatalog({ version: "test", categories: [
  { id: "traffic", title: "Traffic light colors", answers: ["Red", "Yellow", "Green"] },
] }, { numericFallback: false });

function game({ count = 4, mode = "private", matchSeed = epicSeed, enabled = true } = {}) {
  const clock = makeClock();
  const audit = [];
  const players = Array.from({ length: count }, (_, i) => ({ id: `u${i}`, key: `p${i}`, type: "credentials", connected: true }));
  const settings = { ...defaults, epicEvents: enabled, epicIntroMs: 25, epicTieHoldMs: 40, epicFlipMs: 60, revealMs: 30 };
  const match = new Match({ id: "epic", mode, capacity: 10, players, catalog, settings, clock,
    seed: matchSeed, forcedEvent: 15, audit: (kind, data) => audit.push({ kind, data }), notify() {} });
  const advance = () => clock.tick(match.deadline - clock.now());
  const choose = (key, text, seq = 1) => match.draft(key, { roundId: match.round.id, seq, text });
  match.start();
  return { match, advance, clock, choose, audit };
}

it.each(["public", "private"])("activates once at the five-percent threshold in %s matches", (mode) => {
  const { match, advance, audit } = game({ mode });
  const view = match.view("p0");
  expect(view).toMatchObject({ variant: "epic", roundLimit: 4, state: "EPIC_INTRO" });
  expect(match.mode).toBe(mode);
  const originalRoll = match.epicRoll;
  advance();
  expect(match.view("p0")).toMatchObject({ variant: "epic", roundLimit: 4, state: "INPUT" });
  expect(match.epicRoll).toBe(originalRoll);
  expect(audit.filter(({ kind }) => kind === "match:start")).toHaveLength(1);
  const outside = seed((roll) => roll >= 0.05 && roll < 0.052);
  expect(game({ mode, matchSeed: outside }).match.view("p0").variant).toBe("standard");
  expect(game({ mode, enabled: false }).match.epicRoll).toBeNull();
});

it.each([
  { picks: ["A", "A", "A", "B", "B", "B", "B"], winner: "B", count: 4 },
  { picks: ["A", "A", "A", "A", "B", "B", "B"], winner: "A", count: 4 },
  { picks: ["A", "A", "A", "A"], winner: "A", count: 4 },
  { picks: ["A", "B", "B", "A", null], winner: "A", count: 2, flip: 0 },
  { picks: ["A", "B", "B", "A", null], winner: "B", count: 2, flip: 0.5 },
  { picks: [null, null], winner: null, count: 0 },
])("scores $picks with $winner surviving", ({ picks, winner, count, flip }) => {
  let flips = 0;
  const epicChoices = { A: { text: "Red" }, B: { text: "Green" } };
  const round = { entrants: picks.map((_, i) => `p${i}`), drafts: new Map(picks.map((text, i) => [`p${i}`, { text }])), epicChoices };
  const outcome = resolveEpicRound(round, () => { flips++; return flip; }, () => false);
  expect(outcome.winner).toBe(winner);
  expect(outcome.rows.filter(({ reason }) => !reason)).toHaveLength(count);
  expect(flips).toBe(flip == null ? 0 : 1);
  if (flip != null) expect(outcome.rows.at(-1).reason).toBe("EMPTY_ANSWER");
});

it("accepts only current private picks during the exact 15-second input window", () => {
  const { match, choose, advance, clock } = game();
  advance();
  const { round, deadline } = match.view("p0");
  expect(deadline - round.started).toBe(15_000);
  expect(round.epic.choices).toEqual(match.view("p1").round.epic.choices);
  expect(round.epic.choices).toHaveLength(2);
  expect(round).not.toHaveProperty("choices");
  expect(new Set(round.epic.choices.map(({ text }) => text)).size).toBe(2);
  for (const field of ["competitors", "abilities", "event", "selection", "quest", "ai"]) expect(round).not.toHaveProperty(field);
  expect(choose("p0", "A")).toMatchObject({ validation: "VALID" });
  expect(choose("p0", "B", 2)).toMatchObject({ validation: "VALID" });
  expect(choose("p0", "Yellow", 3)).toEqual({ error: "INVALID_ANSWER" });
  expect(choose("p0", "A", 1)).toEqual({ error: "STALE_DRAFT" });
  expect(match.view("p0").round.own).toMatchObject({ seq: 2, text: "B" });
  expect(match.view("p1").round).toMatchObject({ own: { text: "" }, epic: { totals: null, winner: null } });
  expect(choose("spectator", "B")).toEqual({ error: "INPUT_CLOSED" });
  choose("p1", "A");
  match.forfeit("p1");
  clock.tick(14_999);
  expect(choose("p2", "A")).toMatchObject({ validation: "VALID" });
  clock.tick(1);
  expect(match.view("p0").round.epic.totals).toEqual({ A: 1, B: 1 });
  expect(choose("p0", "A", 3)).toEqual({ error: "INPUT_CLOSED" });
  advance();
  expect(match.view("p0").round.results.find(({ key }) => key === "p1").reason).toBe("FORFEIT");
  advance();
  expect(match.result).toMatchObject({ kind: "WIN" });
  expect(["p0", "p2"]).toContain(match.result.keys[0]);
});

it("ends with no credited winner when there are no valid votes", () => {
  const { match, advance, audit } = game();
  advance();
  advance();
  expect(match.view("p0").round.epic).toMatchObject({ totals: { A: 0, B: 0 }, winner: null, coin: null });
  advance();
  expect(match.result).toEqual({ kind: "NO_WINNER", keys: [], reason: null });
  expect(audit.at(-1).data.stats.map(({ result }) => result)).toEqual(Array(4).fill("LOSS"));
});

it("leaves Epic wallets untouched even with the standard survival cost enabled", () => {
  const { match, choose, advance } = game();
  expect(match.rules.survivalCostEnabled).toBe(true);
  for (const player of match.players) player.points = 0;
  advance();
  for (const { key } of match.players) choose(key, "A");
  advance();
  expect(match.players.every(({ points, alive }) => points === 0 && alive)).toBe(true);
  expect(match.view("p0")).not.toHaveProperty("survivalCost");
});

it("starts a duel for two Epic finalists and awards a win when one departs", () => {
  const { match, clock } = game({ count: 2 });
  expect(match.state).toBe("FINAL_COUNTDOWN");
  match.forfeit("p1");
  clock.tick(15_000);
  expect(match.result).toMatchObject({ kind: "WIN", keys: ["p0"] });
});

it("finishes at the original player count with a draw for the surviving humans", () => {
  const { match, choose, advance } = game();
  advance();
  for (let round = 1; round <= 4; round++) {
    expect(match.view("p0")).toMatchObject({ roundLimit: 4, round: { number: round }, state: "INPUT" });
    choose("p0", "A");
    choose("p1", "A");
    choose("p2", "A");
    if (round === 1) choose("p3", "B");
    advance();
    advance();
  }
  expect(match.result).toMatchObject({ kind: "DRAW", keys: ["p0", "p1", "p2"] });
});

it("starts the shared duel after a majority leaves exactly two players", () => {
  const { match, choose, advance } = game({ count: 3 });
  advance();
  choose("p0", "A");
  choose("p1", "A");
  choose("p2", "B");
  advance();
  expect(match.state).toBe("REVEAL");
  advance();
  expect(match.state).toBe("FINAL_COUNTDOWN");
  expect(match.view("p0").finale.scores).toEqual({ p0: 0, p1: 0 });
});

it("uses the server timeline for a late mount and shows a still result in reduced motion", () => {
  const coin = { flipAt: 1000, landsAt: 2000 };
  expect(epicCoinPose(999, coin, null, false)).toEqual({ face: "A / B" });
  expect(epicCoinPose(1500, coin, null, false)).toEqual({ angle: 765, height: 36 });
  expect(epicCoinPose(2300, coin, null, false).angle % 180).toBe(90);
  expect(epicCoinPose(2300, coin, "B", false)).toEqual({ angle: 180, height: 0 });
  expect(epicCoinPose(1500, coin, null, true)).toEqual({ face: "A / B" });
  expect(epicCoinPose(2300, coin, "B", true)).toEqual({ face: "B" });
});
