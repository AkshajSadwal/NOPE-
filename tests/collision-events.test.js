import { expect, it } from "vitest";
import { makeCatalog } from "../backend/game/categories.js";
import { Match, resolveAnswers } from "../backend/game/match.js";
import { defaults } from "../backend/game/settings.js";
import { makeClock } from "./helpers/clock.js";

const answers = ["Alder", "Birch", "Cedar", "Dogwood", "Elm", "Fir", "Ginkgo", "Hazel", "Juniper", "Maple"];
const source = { version: "collision-events", categories: [{ id: "trees", title: "Tree names", answers:
  answers.map((text) => ({ text, aliases: [text.slice(0, 2)] })) }] };
const catalog = makeCatalog(source);
const participants = Array.from({ length: 5 }, (_, index) => ({ id: `account-${index}`, key: `p${index}`,
  name: `Player ${index}`, type: "account", connected: true }));

function makeMatch(id, { answerMode = "TYPE", count = 4, eligible = [23, 24], customCatalog = catalog, prepare } = {}) {
  const clock = makeClock();
  const log = [];
  const match = new Match({ id: "collision", mode: "private", capacity: 5, players: participants.slice(0, count), catalog: customCatalog,
    settings: { ...defaults, answerMode, ordinaryEvents: true, epicEvents: false, enabledEventIds: eligible, forcedEventId: id },
    clock, audit: (kind, data) => log.push({ kind, data }), notify() {}, seed: "collision-events" });
  prepare?.(match);
  const advance = () => clock.tick(match.deadline - clock.now());
  const input = () => { while (["EVENT_SELECTION", "EVENT_ANNOUNCEMENT"].includes(match.state)) advance(); };
  const pick = (key, text, seq = 1, inputPhase = match.inputPhase) => match.draft(key, { roundId: match.round.id, text, seq, inputPhase });
  match.start();
  return { match, clock, advance, input, pick, log };
}

const safe = (round) => round.category.answers.filter((answer) => !round.ai.includes(answer));

it.each(["TYPE", "SELECT"])("reopens the same %s round once and retains only accepted answers", (answerMode) => {
  const { match, clock, input, pick, advance, log } = makeMatch(23, { answerMode });
  input();
  const round = match.round;
  const [a, b, c, d] = safe(round);
  const ai = round.ai;
  const initialView = match.view("p0").round;
  const initialDeadline = match.deadline;
  const staleTimer = match.timer.callback;
  pick("p0", a.text);
  pick("p1", answerMode === "SELECT" ? a.text : a.text.slice(0, 2).toUpperCase());
  pick("p2", d.text);
  advance();
  expect(match.state).toBe("SECOND_THOUGHTS");
  expect(match.number).toBe(1);
  expect(match.deadline).toBe(initialDeadline + 10_000);
  expect(round.rows).toBeNull();
  expect(log.filter(({ kind }) => kind === "round")).toHaveLength(0);
  expect(match.players.every(({ alive }) => alive)).toBe(true);
  const resumed = match.view("p0").round;
  expect(resumed).toMatchObject({ id: initialView.id, category: initialView.category, inputPhase: "reconsideration",
    lockAt: initialDeadline + 10_000, reconsideration: { startedAt: initialDeadline, endsAt: initialDeadline + 10_000 },
    own: { text: a.text, seq: 1, validation: "VALID" }, drafts: [], ai: null, results: null });
  expect(resumed.choices).toEqual(initialView.choices);
  const observer = match.view("spectator").round;
  expect(observer).toMatchObject({ canInput: false, reconsideration: resumed.reconsideration, drafts: [], ai: null, results: null });
  expect(Object.keys(observer.reconsideration)).toEqual(["startedAt", "endsAt"]);
  expect(observer.own.text).toBe("");
  expect(pick("p1", b.text, 2, "initial")).toEqual({ error: "STALE_INPUT_PHASE" });
  expect(match.assist("p0", round.id, "initial")).toEqual({ error: "STALE_INPUT_PHASE" });
  expect(pick("p0", b.text)).toEqual({ error: "STALE_DRAFT" });
  staleTimer();
  match.resolve();
  expect(match.state).toBe("SECOND_THOUGHTS");
  clock.tick(9_999);
  expect(pick("p1", b.text, 2).validation).toBe("VALID");
  expect(pick("p1", c.text, 3).validation).toBe("VALID");
  expect(pick("p3", b.text).validation).toBe("VALID");
  advance();
  expect(match.state).toBe("REVEAL");
  expect(round.ai).toBe(ai);
  expect(Object.isFrozen(ai)).toBe(true);
  expect(round.rows.map(({ answer }) => answer)).toEqual([a, c, d, b]);
  expect(match.players.every(({ alive }) => alive)).toBe(true);
  expect(pick("p1", b.text, 4)).toEqual({ error: "INPUT_CLOSED" });
  match.resolve();
  match.commitRound();
  const scored = log.filter(({ kind }) => kind === "round");
  expect(scored).toHaveLength(1);
  expect(scored[0].data.secondThoughts).toEqual({ activated: true, aiLocked: true,
    initialDeadline, extendedDeadline: initialDeadline + 10_000 });
});

it.each(["unique", "invalid", "empty", "forfeited match"])("skips the reconsideration phase for %s drafts", (scenario) => {
  const { match, input, pick, advance, log } = makeMatch(23);
  input();
  const [a, b] = safe(match.round);
  if (scenario === "unique") { pick("p0", a.text); pick("p1", b.text); }
  if (scenario === "invalid") { pick("p0", "invented"); pick("p1", "invented"); }
  if (scenario === "forfeited match") { pick("p0", a.text); pick("p1", a.text); match.forfeit("p1"); }
  advance();
  expect(match.state).toBe("REVEAL");
  expect(log.at(-1).data.secondThoughts).toMatchObject({ activated: false, extendedDeadline: null });
});

it("keeps an AI collision throughout reconsideration and applies elimination and stats once", () => {
  const { match, input, pick, advance, log } = makeMatch(23, { count: 2 });
  input();
  const original = match.round.ai[0];
  pick("p0", original.text);
  pick("p1", safe(match.round)[0].text);
  advance();
  expect(match.state).toBe("SECOND_THOUGHTS");
  advance();
  expect(match.state).toBe("REVEAL");
  expect(match.round.rows[0]).toMatchObject({ answer: original, aiMatch: true, reason: "ANSWER_COLLISION" });
  advance();
  match.resolve();
  match.commitRound();
  expect(log.filter(({ kind }) => kind === "match:end").map(({ data }) => data.stats)).toEqual([
    [{ account: "account-0", result: "LOSS" }, { account: "account-1", result: "WIN" }],
  ]);
});

it("assigns a single private challenge to a living entrant and retains it across repeated views", () => {
  const { match, advance, input } = makeMatch(24, { count: 5, prepare: (game) => { game.players[4].alive = false; } });
  const chosen = match.round.params.role;
  expect(match.round.entrants).toContain(chosen);
  expect(chosen).not.toBe("p4");
  expect(match.view(chosen).round.allianceChallenge).toBeUndefined();
  expect(match.view(chosen).round.selection).not.toHaveProperty("role");
  advance();
  for (const { key } of participants) {
    const round = match.view(key).round;
    expect(round.event.role).toBeNull();
    expect(round.allianceResult).toBeUndefined();
    expect(round.allianceChallenge).toBe(key === chosen ? true : undefined);
  }
  input();
  expect(match.view(chosen).round.allianceChallenge).toBe(true);
  expect(match.view("spectator").round.allianceChallenge).toBeUndefined();
});

it("excludes alliance when there is no viable successor category", () => {
  const { match } = makeMatch(24, { customCatalog: makeCatalog(source, { numericFallback: false }), count: 4 });
  expect(match.round.candidates).toEqual([23]);
  expect(match.round.forced).toMatchObject({ activated: false, reason: "NO_FEASIBLE_FOLLOWING_ROUND" });
  const lastPlayer = makeMatch(24, { count: 1 }).match;
  expect(lastPlayer.round).toBeNull();
  expect(lastPlayer.result.kind).toBe("WIN");
});

it.each([
  { pick: "human", other: "human", earned: true },
  { pick: "human", other: "human", third: "human", earned: true },
  { pick: "AI", other: "human", reason: "ALLIANCE_AI_COLLISION" },
  { pick: "AI", other: "AI", reason: "ALLIANCE_AI_COLLISION" },
  { pick: "human", other: "unique" },
  { pick: "invented", other: "human", reason: "INVALID_ANSWER" },
  { pick: "", other: "human", reason: "EMPTY_ANSWER" },
])("resolves the alliance $pick / $other with the same priority in either entrant order", (scenario) => {
  const { match, input, pick } = makeMatch(24);
  input();
  const round = match.round;
  const chosen = round.params.role;
  const [other, third] = round.entrants.filter((key) => key !== chosen);
  const [a, b] = safe(round);
  const choices = { human: a.text.slice(0, 2), AI: round.ai[0].text, unique: b.text };
  round.immuneKeys.add(chosen);
  pick(chosen, choices[scenario.pick] ?? scenario.pick);
  pick(other, scenario.other === "human" ? a.text : choices[scenario.other]);
  if (scenario.third) pick(third, a.text);
  function result(entrants) { return resolveAnswers({ ...round, entrants }, match.rng).find(({ key }) => key === chosen); }
  const challenged = result(round.entrants);
  expect(result([...round.entrants].reverse())).toEqual(challenged);
  expect(challenged.reason).toBe(scenario.reason);
  expect(Boolean(challenged.allianceEarned)).toBe(Boolean(scenario.earned));
  if (scenario.earned) {
    const matched = resolveAnswers(round, match.rng).filter(({ key, humanMatches }) => key !== chosen && humanMatches);
    expect(matched).toHaveLength(scenario.third ? 2 : 1);
    expect(matched.every(({ reason }) => reason === "ANSWER_COLLISION")).toBe(true);
  }
});

it.each([false, true])("grants immunity only for the following round and expires it after reconsideration or normal scoring (%s)", (useImmunity) => {
  const { match, input, pick, advance, log } = makeMatch(24);
  input();
  const chosen = match.round.params.role;
  const [partner, ...others] = match.round.entrants.filter((key) => key !== chosen);
  const [a, b, c] = safe(match.round);
  pick(chosen, a.text);
  pick(partner, a.text);
  pick(others[0], b.text);
  pick(others[1], c.text);
  advance();
  expect(match.view(partner).round.allianceResult).toEqual({ key: chosen, outcome: "ALLIANCE_SUCCESS", grantedForRound: 2 });
  expect(match.view(chosen).roster.find(({ key }) => key === chosen).aiImmunity).toBeUndefined();
  match.commitRound();
  expect(log.filter(({ kind }) => kind === "round")).toHaveLength(1);
  match.rng = () => 0;
  advance();
  expect(match.round.event.id).toBe(23);
  expect(match.view(chosen).roster.find(({ key }) => key === chosen).aiImmunity).toBe(true);
  input();
  const [d, e, f] = safe(match.round);
  pick(chosen, useImmunity ? match.round.ai[0].text : f.text);
  pick(others[0], d.text);
  pick(others[1], e.text);
  advance();
  if (useImmunity) {
    expect(match.state).toBe("SECOND_THOUGHTS");
    expect(match.view(chosen).roster.find(({ key }) => key === chosen).aiImmunity).toBe(true);
    advance();
  }
  expect(match.state).toBe("REVEAL");
  expect(match.view(chosen).roster.find(({ key }) => key === chosen)).toMatchObject({ alive: true });
  expect(match.view(chosen).roster.find(({ key }) => key === chosen).aiImmunity).toBeUndefined();
  expect(Boolean(match.round.rows.find(({ key }) => key === chosen).aiImmunityUsed)).toBe(useImmunity);
  const scored = log.filter(({ kind }) => kind === "round").at(-1);
  expect(scored.data.answers.find(({ player }) => player === chosen).aiImmunity).toEqual({ validForRound: 2,
    expiredAtRound: 2, preventedElimination: useImmunity });
  advance();
  expect(match.number).toBe(3);
  expect(match.round.immuneKeys.size).toBe(0);
  match.void("SERVER_INTERRUPTED");
  expect(match.players.every(({ aiImmunityRound }) => aiImmunityRound === null)).toBe(true);
});

it("clears a shield earned in a match-ending round without activating it", () => {
  const { match, input, pick, advance, log } = makeMatch(24, { count: 2 });
  input();
  const { role } = match.round.params;
  const [answer] = safe(match.round);
  for (const key of match.round.entrants) pick(key, answer.text);
  advance();
  expect(match.players.find(({ key }) => key === role).aiImmunityRound).toBe(2);
  expect(match.view(role).roster.every(({ aiImmunity }) => !aiImmunity)).toBe(true);
  advance();
  expect(match.result).toMatchObject({ kind: "WIN", keys: [role] });
  expect(match.players.every(({ aiImmunityRound }) => aiImmunityRound === null)).toBe(true);
  expect(log.filter(({ kind }) => kind === "round")).toHaveLength(1);
  expect(makeMatch(23, { count: 2 }).match.round.immuneKeys.size).toBe(0);
});

it.each([
  { event: 3, pick: "ai", trap: true, reason: "KILLER_WORD" },
  { event: 9, pick: "ai", other: "ai", reason: "ANSWER_COLLISION" },
  { event: 9, pick: "secondAI", protected: true },
  { event: 13, pick: "match", other: "match", reason: "ANSWER_COLLISION" },
  { event: 8, pick: "invented", reason: "INVALID_ANSWER" },
  { event: 17, pick: "", reason: "EMPTY_ANSWER" },
  { event: 15, pick: "unique", protected: true },
])("applies inherited immunity only to the applicable AI collision in event $event", (scenario) => {
  const { match, input, pick } = makeMatch(scenario.event, { eligible: [scenario.event] });
  input();
  const round = match.round;
  const [a, b] = safe(round);
  const choices = { ai: round.ai[0]?.text, secondAI: round.ai[1]?.text, match: a.text, unique: b.text };
  pick("p0", choices[scenario.pick] ?? scenario.pick);
  if (scenario.other) pick("p1", choices[scenario.other]);
  if (scenario.trap) round.params.trap = round.ai[0];
  round.immuneKeys.add("p0");
  const result = resolveAnswers(round, () => 0)[0];
  expect(result.reason).toBe(scenario.reason);
  expect(Boolean(result.aiImmunityUsed)).toBe(Boolean(scenario.protected));
});
