import { expect, it, vi } from "vitest";
import { makeCatalog } from "../backend/game/categories.js";
import { Match } from "../backend/game/match.js";
import { Rooms } from "../backend/game/rooms.js";
import { defaults } from "../backend/game/settings.js";
import { lockThreats } from "../backend/game/v2-events.js";
import { configDefaults } from "../shared/game-config.js";
import { defaultRules } from "../shared/v2-rules.js";
import { loadVoices } from "../backend/server/voices.js";
import { nextVoiceCue } from "../frontend/lib/voice-queue.js";
import { makeClock } from "./helpers/clock.js";

const catalog = makeCatalog({ version: "test", categories: [] });
const roster = (count) => Array.from({ length: count }, (_, i) =>
  ({ id: "u" + i, key: "p" + i, name: "Player " + i, type: "credentials", connected: true }));
const quest = (id, ...targets) => ({ id, targets, choices: [] });
const safe = (round, high = false) => round.category.answers.find(({ id }) =>
  id !== round.threats.ai.id && id !== round.threats.killer?.id && round.threats.high.includes(id) === high).id;

function game({ event = null, count = 4, tune, voices, onPublish } = {}) {
  const clock = makeClock();
  const rules = structuredClone(defaultRules);
  tune?.(rules);
  const records = [];
  const match = new Match({ id: "test", mode: "private", capacity: count, players: roster(count), clock, catalog,
    settings: { ...defaults, rules, voices, ordinaryEvents: Boolean(event), epicEvents: false, enabledEventIds: event && [event] },
    forcedEvent: event, seed: "v2", audit: (kind, payload) => records.push({ kind, payload }), notify: () => onPublish?.(match) });
  match.start();
  let sequence = 0;
  const action = (key, kind, fields = {}) => match.action(key, { kind, roundId: match.round?.id, requestId: "request-" + ++sequence,
    window: match.round?.inputWindow, ...fields });
  const advance = () => clock.tick(match.deadline - clock.now());
  const discussion = () => {
    while (["EVENT_SELECTION", "EVENT_ANNOUNCEMENT", "CATEGORY_VOTE", "BRIEFING"].includes(match.state)) advance();
    for (const state of match.round.states.values()) state.quest = null;
    return match.round;
  };
  return { match, clock, action, advance, discussion, records };
}

it("freezes freshly published configuration at roster lock and refuses unavailable configuration", async () => {
  const clock = makeClock();
  let config = { ...configDefaults(), version: 1 };
  const rooms = new Rooms({ clock, settings: defaults, catalog, audit() {}, publish() {}, readConfig: async () => config });
  const players = roster(3);
  rooms.join(players[0], { mode: "create", capacity: 3 });
  const room = rooms.members.get(players[0].id);
  players.slice(1).forEach((player) => rooms.join(player, { mode: "private", code: room.code }));
  const saved = config;
  config = null;
  expect(await room.startPrivate(players[0].id)).toEqual({ error: "CONFIG_UNAVAILABLE" });
  config = saved;
  config.rules.general.startingPoints = 6;
  expect(await room.startPrivate(players[0].id)).toEqual({ ok: true });
  config.rules.general.startingPoints = 99;
  config.rules.survivalCostEnabled = false;
  config.rules.survivalCostPerRound = 4;
  expect(room.match.players.map(({ points }) => points)).toEqual([6, 6, 6]);
  expect(room.match.rules).toMatchObject({ general: { startingPoints: 6 }, survivalCostEnabled: true, survivalCostPerRound: 1 });
  expect(Object.isFrozen(room.match.rules.general)).toBe(true);
  const nextPlayers = roster(3).map((player) => ({ ...player, id: "next-" + player.id }));
  rooms.join(nextPlayers[0], { mode: "create", capacity: 3 });
  const next = rooms.members.get(nextPlayers[0].id);
  nextPlayers.slice(1).forEach((player) => rooms.join(player, { mode: "private", code: next.code }));
  expect(await next.startPrivate(nextPlayers[0].id)).toEqual({ ok: true });
  expect(next.match.rules).toMatchObject({ survivalCostEnabled: false, survivalCostPerRound: 4 });
  rooms.shutdown();
});

it("samples weighted AI and preserves the high and zero probabilities without exposing the lock", () => {
  const choices = Array.from({ length: 7 }, (_, i) => ({ id: "a" + i, text: "Answer " + i }));
  const rng = (roll) => [0, 0, 0, 0, roll, 0].values();
  for (const [roll, expected] of [[0.249, "a0"], [0.25, "a1"], [0.5, "a4"]]) {
    const values = rng(roll);
    const state = lockThreats(choices, defaultRules.ai, 22, defaultRules.modifiers, () => values.next().value);
    expect(state).toMatchObject({ high: ["a0", "a1"], zero: ["a2", "a3"], ai: { id: expected } });
    expect(state.lowPercent).toBeCloseTo(50 / 3);
  }
  const { match, advance, action } = game({ event: 16 });
  const starting = match.view("p0").round;
  expect(starting.selection.selectedId).toBe(16);
  expect(starting).not.toHaveProperty("choices");
  advance();
  expect(match.state).toBe("EVENT_ANNOUNCEMENT");
  expect(match.view("p0").round.announcement.audio).toBeNull();
  advance();
  expect(match.state).toBe("BRIEFING");
  const view = match.view("p0").round;
  expect(view.choices.every(({ risk, high }) => risk === null && high === false)).toBe(true);
  expect(view).not.toHaveProperty("ai");
  expect(match.view("spectator").round).not.toHaveProperty("own");
  expect(view.own.quest.id).not.toBeOneOf([24, 25, 26, 32, 38, 39]);
  expect(action("p0", "select", { answerId: view.choices[0].id }).error).toBe("INPUT_CLOSED");
});

it("keeps human matches safe, requires separate readiness and starts arithmetic with two survivors", () => {
  const { match, action, advance, clock, discussion } = game();
  const round = discussion();
  expect(match.deadline - round.discussionStarted).toBe(90_000);
  for (const key of ["p0", "p1"]) {
    expect(action(key, "ready", { ready: true }).error).toBe("VOTE_CLOSED");
    expect(action(key, "select", { answerId: safe(round) })).toEqual({ ok: true });
    expect(action(key, "lock")).toEqual({ ok: true });
    expect(action(key, "select", { answerId: round.threats.ai.id }).error).toBe("INPUT_CLOSED");
    action(key, "ready", { ready: true });
  }
  expect(match.state).toBe("DISCUSSION");
  advance();
  expect(match.state).toBe("REVEAL");
  expect(round.results.filter(({ reason }) => !reason).map(({ key }) => key)).toEqual(["p0", "p1"]);
  advance();
  expect(match.state).toBe("FINAL_COUNTDOWN");
  expect(match.view("p0")).not.toHaveProperty("round");
  expect(match.view("p0").points).toBe(2);
  expect(match.view("p0")).not.toHaveProperty("survivalCost");
  expect(match.chatEnabled).toBe(false);
  advance();
  const q = match.view("p0").finale.question;
  expect(q).not.toHaveProperty("solution");
  const solve = (key, answer, requestId) => action(key, "solve", { questionId: q.id, answer, ...(requestId && { requestId }) });
  const correct = match.finale.question.solution;
  expect(solve("p0", correct + 1, "wrong")).toEqual({ error: "INCORRECT_ANSWER" });
  expect(solve("p0", correct).error).toBe("ANSWER_COOLDOWN");
  clock.tick(match.rules.finale.cooldown);
  expect(solve("p0", correct + 1, "wrong")).toEqual({ error: "INCORRECT_ANSWER" });
  expect(match.view("p0").finale.cooldown).toBe(clock.now());
  expect(solve("p1", correct, "correct")).toEqual({ ok: true });
  expect(solve("p1", correct, "correct")).toEqual({ ok: true });
  expect(solve("p0", correct).error).toBe("QUESTION_CLOSED");
  expect(match.view("p0").finale.scores).toEqual({ p0: 0, p1: 1 });
  expect(match.view("p0").points).toBe(2);
});

it("charges purchases once, hides the purchaser, and carries exactly one Overtime across Time Thief", () => {
  const snapshots = [];
  const { match, action, advance, discussion, clock } = game({ event: 17, tune: (r) => { r.general.startingPoints = 12; },
    onPublish: (game) => snapshots.push(game.view("p0")) });
  const round = discussion();
  const initial = match.deadline;
  expect(initial - round.discussionStarted).toBe(80_000);
  action("p0", "select", { answerId: safe(round, true) });
  action("p0", "lock");
  snapshots.length = 0;
  const id = { ability: 11, requestId: "overtime" };
  expect(action("p0", "purchase", id)).toEqual({ ok: true });
  expect(action("p0", "purchase", id)).toEqual({ ok: true });
  expect(action("p0", "purchase", { ...id, ability: 1 }).error).toBe("REQUEST_REUSED");
  expect(action("p1", "purchase", { ability: 11 }).error).toBe("ABILITY_ALREADY_USED");
  expect(snapshots).toHaveLength(1);
  expect(snapshots[0]).toMatchObject({ deadline: initial + 30_000, points: 10, lastAction: { requestId: "overtime" } });
  expect(match.player("p0").points).toBe(10);
  expect(match.player("p1").points).toBe(12);
  expect(match.deadline).toBe(initial + 30_000);
  const other = match.view("p1");
  expect(other.round.hints).toEqual({ overtime: true });
  expect(other.roster[0]).not.toHaveProperty("points");
  expect(other).not.toHaveProperty("lastAction");
  expect(action("p0", "select", { answerId: safe(round) }).error).toBe("INPUT_CLOSED");
  advance();
  expect(match.state).toBe("CHAT_ONLY");
  expect(match.deadline - clock.now()).toBe(10_000);
  expect(action("p1", "purchase", { ability: 1 }).error).toBe("ABILITY_CLOSED");
  advance();
  expect(match.player("p0").points).toBe(9);
  round.finish();
  expect(match.view("p0").round.own.ledger.filter(({ label }) => label === "Survival cost")).toHaveLength(1);
});

it("cancels every quest under Blackout and compensates departing targets only once", () => {
  const { match, advance, action } = game({ event: 30, tune: (r) => { r.general.startingPoints = 10; } });
  advance();
  advance();
  match.round.states.get("p0").quest = quest(7, "p2", "p3");
  match.forfeit("p2");
  expect(match.player("p0").points).toBe(11);
  expect(match.view("p0").round.own.questOutcome).toBe("cancelled");
  expect(action("p1", "purchase", { ability: 9 })).toEqual({ ok: true });
  expect(match.view("p1").points).toBe(3);
  expect(action("p0", "purchase", { ability: 9 }).error).toBe("ABILITY_DISABLED");
  match.forfeit("p3");
  expect(match.player("p0").points).toBe(11);
  expect(match.blackoutPrice).toBe(8);
  expect(match.view("p0").round.openQuests).toEqual([]);
  expect(match.view("p0").round.hints).toEqual({ blackout: true });
});

it("offers a private rescue, preserves an initially fulfilled quest, and settles by new lock order once", () => {
  const { match, action, advance, discussion, records } = game({ count: 5, tune: (r) => { r.general.startingPoints = 12; } });
  const round = discussion();
  round.states.get("p0").quest = quest(35, "p1");
  round.states.get("p0").shield = true;
  round.states.get("p2").quest = quest(17, "p4");
  round.states.get("p3").quest = quest(17, "p4");
  for (const key of ["p0", "p1", "p2", "p3", "p4"]) {
    action(key, "select", { answerId: ["p0", "p1"].includes(key) ? round.threats.ai.id : safe(round) });
  }
  action("p3", "lock");
  action("p2", "lock");
  advance();
  expect(match.state).toBe("RESCUE_OFFER");
  expect(match.view("p0").round.own.rescueOffered).toBeFalsy();
  expect(match.view("p1").round.own.rescueOffered).toBe(true);
  expect(match.view("p0").round).not.toHaveProperty("results");
  expect(action("p1", "purchase", { ability: 3 })).toEqual({ ok: true });
  expect(match.view("p1").points).toBe(9);
  expect(action("p1", "select", { answerId: safe(round), window: "discussion" }).error).toBe("INPUT_CLOSED");
  expect(action("p1", "select", { answerId: safe(round) })).toEqual({ ok: true });
  advance();
  action("p1", "lock");
  expect(match.state).toBe("REVEAL");
  expect(round.results[0].reason).toBeNull();
  expect(match.view("p0").round.own.questOutcome).toBe("fulfilled");
  expect(match.player("p3").points).toBe(17);
  expect(match.player("p2").points).toBe(14);
  expect(match.player("p4").points).toBe(2);
  const record = records.find(({ kind }) => kind === "round");
  expect(JSON.stringify(record)).not.toMatch(/questOutcome|ledger|points|SPY/u);
  round.finish();
  expect(records.filter(({ kind }) => kind === "round")).toHaveLength(1);
});

it("shares exactly six seconds of spin even with an old timing override", () => {
  const voices = loadVoices();
  const { match, advance, clock } = game({ event: 10, voices, tune: (rules) => { rules.timing.spin = 8000; } });
  const selection = match.view("p0").round.selection;
  expect(match.rules.timing.spin).toBe(6000);
  expect(selection.endsAt - selection.startedAt).toBe(6000);
  expect(selection.revealAt - selection.startedAt).toBe(4825);
  expect(selection.audio).toEqual({ url: voices.get("event-spin-electric-warp-6s").url, durationMs: 6000,
    startedAt: selection.startedAt, endsAt: selection.endsAt });
  clock.tick(5999);
  expect(match.state).toBe("EVENT_SELECTION");
  expect(match.view("p1").round.selection).toEqual(selection);
  advance();
  expect(match.state).toBe("EVENT_ANNOUNCEMENT");
  expect(match.view("p0").round.announcement.audio).toEqual(selection.announcementAudio);
  expect(selection.announcementAudio.startedAt).toBe(selection.endsAt);
  expect(match.deadline - selection.endsAt).toBe(voices.get("event-10").durationMs + 2000);
  expect(match.view("p0").round).not.toHaveProperty("choices");
  advance();
  expect(match.state).toBe("BRIEFING");
  expect(match.view("p0").round.hints.safe).not.toBe(match.round.threats.ai.text);
  expect(match.deadline - clock.now()).toBe(15_000);
});

it("keeps voting and discussion at their full lengths and sends only relevant countdown cues", () => {
  const { match, advance, clock, action } = game({ event: 20, voices: loadVoices() });
  const names = (key) => match.voiceView(key).map(({ name }) => name);
  advance();
  expect(match.state).toBe("EVENT_ANNOUNCEMENT");
  advance();
  expect(match.state).toBe("CATEGORY_VOTE");
  expect(match.deadline - clock.now()).toBe(15_000);
  expect(names("p0")).toEqual(["category-vote-start"]);
  expect(names("p1")).toEqual(names("p0"));
  advance();
  advance();
  const before = match.deadline;
  expect(before - clock.now()).toBe(90_000);
  action("p0", "select", { answerId: safe(match.round) });
  action("p0", "lock");
  expect(names("p0")).toContain("answer-lock-confirmed");
  expect(names("p1")).not.toContain("answer-lock-confirmed");
  clock.tick(before - clock.now() - 10_000);
  expect(names("p0")).not.toContain("ten-seconds-left");
  expect(names("p1")).toContain("ten-seconds-left");
  expect(action("p1", "purchase", { ability: 11 }).ok).toBe(true);
  expect(names("p0")).toContain("overtime");
  expect(names("p1")).not.toContain("ten-seconds-left");
  expect(match.deadline - before).toBe(30_000);
});

it("ends the elimination cue before the terminal match announcement", () => {
  const { match, advance, discussion } = game({ voices: loadVoices() });
  discussion();
  advance();
  expect(match.state).toBe("REVEAL");
  expect(match.voiceView("p0").map(({ name }) => name)).toEqual(["elimination-1"]);
  advance();
  expect(match.result.kind).toBe("NO_WINNER");
  expect(match.voiceView("p0").map(({ name }) => name)).toEqual(["no-winner"]);
});

it("keeps math feedback private and discards it when its question is over", () => {
  const { match, advance, action, clock } = game({ count: 2, voices: loadVoices() });
  const names = (key) => match.voiceView(key).map(({ name }) => name);
  expect(names("p0")).toEqual(["math-finale"]);
  expect(names("p1")).toEqual(names("p0"));
  advance();
  const question = match.finale.question;
  expect(action("p0", "solve", { questionId: question.id, answer: question.solution + 1 })).toEqual({ error: "INCORRECT_ANSWER" });
  expect(names("p0")).toContain("math-incorrect");
  expect(names("p1")).not.toContain("math-incorrect");
  clock.tick(match.rules.finale.cooldown);
  expect(action("p0", "solve", { questionId: question.id, answer: question.solution }).ok).toBe(true);
  expect(names("p0")).toContain("math-correct");
  expect(names("p0")).not.toContain("math-incorrect");
  expect(names("p1")).not.toContain("math-correct");
});

it("reopens Second Thoughts only for an AI match and respects prior manual locks", () => {
  const { match, action, advance, discussion } = game({ event: 23 });
  const round = discussion();
  action("p0", "select", { answerId: round.threats.ai.id });
  action("p0", "lock");
  action("p1", "select", { answerId: safe(round) });
  action("p2", "select", { answerId: safe(round) });
  advance();
  expect(match.state).toBe("SECOND_THOUGHTS");
  expect(match.view("p2").round).not.toHaveProperty("ai");
  expect(action("p0", "select", { answerId: safe(round) }).error).toBe("INPUT_CLOSED");
  expect(action("p2", "select", { answerId: safe(round, true), window: "discussion" }).error).toBe("INPUT_CLOSED");
  expect(action("p2", "select", { answerId: safe(round, true) })).toEqual({ ok: true });
  advance();
  expect(match.state).toBe("RESCUE_OFFER");
  expect(match.view("p0").round.own.rescueOffered).toBe(true);
});

it("applies the Broker cap and keeps both transfer ledgers private", () => {
  const { match, action, discussion } = game({ event: 34 });
  discussion();
  expect(action("p1", "purchase", { ability: 6 })).toEqual({ ok: true });
  expect(action("p0", "transfer", { target: "p1", amount: -1 }).error).toBe("TRANSFER_UNAVAILABLE");
  const request = { target: "p1", amount: 3, requestId: "broker" };
  expect(action("p0", "transfer", request)).toEqual({ ok: true });
  expect(action("p0", "transfer", request)).toEqual({ ok: true });
  expect(action("p0", "transfer", { target: "p2", amount: 1 }).error).toBe("TRANSFER_UNAVAILABLE");
  expect(match.view("p0").round.own.ledger).toEqual([{ amount: -3, label: "Broker transfer sent" }]);
  expect(match.view("p0").points).toBe(0);
  expect(match.view("p1").points).toBe(4);
  expect(match.view("p1").round.own.ledger).toEqual([
    { amount: -2, label: "POINT VAULT" }, { amount: 3, label: "Broker transfer received" },
  ]);
  expect(match.view("p2").round.own.ledger).toEqual([]);
  expect(match.view("p2").roster[1]).not.toHaveProperty("points");
});

it.each([
  [1, 3, (own) => own.shield],
  [2, 1, (own) => Boolean(own.intel)],
  [4, 1, (own) => own.safe.length === 1],
  [5, 4, (own) => own.quest.id !== 1],
  [6, 2, (own) => own.vault],
  [8, 3, (own) => own.spy.matches],
])("validates, charges once and projects ability %i immediately", (ability, cost, effect) => {
  const { match, action, discussion } = game({ tune: (r) => { r.general.startingPoints = 6; } });
  const round = discussion();
  round.states.get("p0").quest = quest(1);
  const answerId = safe(round);
  const fields = { ability, requestId: "test-purchase" };
  if (ability === 8) {
    Object.assign(fields, { target: "p1", answerId });
    expect(action("p0", "purchase", { ...fields, requestId: "invalid-spy" }).error).toBe("NO_ANSWER_SELECTED");
    expect(match.player("p0").points).toBe(6);
    action("p1", "select", { answerId });
  }
  match.player("p0").points = cost - 1;
  expect(action("p0", "purchase", { ...fields, requestId: "unaffordable" }).error).toBe("INSUFFICIENT_POINTS");
  expect(round.states.get("p0").usedAbility).toBeUndefined();
  match.player("p0").points = 6;
  const before = match.view("p0").round.own;
  expect(action("p0", "purchase", fields).ok).toBe(true);
  expect(action("p0", "purchase", fields).ok).toBe(true);
  const saved = match.view("p0");
  expect(saved.points).toBe(6 - cost);
  expect(saved.round.own.ledger).toHaveLength(1);
  expect(effect(saved.round.own)).toBe(true);
  expect(before.ledger).toEqual([]);
  expect(before.safe).toEqual([]);
  expect(match.view("p1").points).toBe(6);
  if (ability === 4) {
    expect(action("p0", "purchase", { ability }).ok).toBe(true);
    expect(new Set(match.view("p0").round.own.safe).size).toBe(2);
    expect(saved.round.own.safe).toHaveLength(1);
  }
});

it.each([[false, 3], [true, 3], [false, 1_000_000]])(
  "credits simultaneous quest and bodyguard bonuses (delayed deadline %s, starting balance %i)", (delayed, starting) => {
  const { match, action, advance, discussion, clock } = game({ count: 5, voices: loadVoices(),
    tune: (rules) => { rules.general.startingPoints = starting; } });
  const round = discussion();
  round.states.get("p0").quest = quest(5, "p4");
  round.states.get("p1").quest = quest(7, "p4", "p3");
  round.states.get("p2").quest = quest(6, "p0");
  for (const player of match.players) action(player.key, "select", { answerId: safe(round, true) });
  if (delayed) {
    clock.jump(match.deadline - clock.now() + 1);
    match.forfeit("p4");
    clock.tick(0);
  } else advance();
  const expected = [3, 3, 1, 0, 0].map((increase) => starting + increase);
  expect(match.players.map(({ points }) => points)).toEqual(expected);
  expect(match.view("p0").round.own.ledger).toEqual([
    { amount: 2, label: "Quest reward" }, { amount: 1, label: "High-risk answer" }, { amount: 1, label: "Bodyguard reward" },
    { amount: -1, label: "Survival cost" },
  ]);
  const { voiceCues, pointRewardRevision } = match.view("p0");
  expect(pointRewardRevision).toBe(3);
  expect(voiceCues.filter(({ name }) => name === "point-reward")).toHaveLength(1);
  const elimination = voiceCues.find(({ name }) => name === "elimination-0");
  expect(nextVoiceCue(voiceCues, elimination.at + elimination.durationMs, new Set([elimination.id])).name).toBe("point-reward");
  round.finish();
  expect(match.players.map(({ points }) => points)).toEqual(expected);
  expect(match.view("p0")).toMatchObject({ pointRewardRevision, voiceCues });
});

it("applies lock-ordered theft, earned credits and survival cost in that order", () => {
  const { match, action, advance, discussion } = game({ count: 5, tune: (rules) => { rules.general.startingPoints = 12; } });
  const round = discussion();
  round.states.get("p0").quest = quest(17, "p4");
  round.states.get("p1").quest = quest(17, "p4");
  round.states.get("p4").quest = quest(3);
  for (const player of match.players) action(player.key, "select", { answerId: safe(round, true) });
  action("p1", "lock");
  action("p0", "lock");
  advance();
  expect(match.players.map(({ points }) => points)).toEqual([15, 18, 12, 12, 3]);
  expect(match.view("p4").round.own.ledger.map(({ amount }) => amount)).toEqual([-6, -3, 1, -1]);
});

it.each([[25, 4, 2, 0], [26, 2, 1, 1]])(
  "uses projected and actual prices in event %i and applies each purchase once", (event, shieldCost, safeCost, closing) => {
  const { match, action, discussion } = game({ event, tune: (rules) => { rules.general.startingPoints = 4; } });
  discussion();
  const own = match.view("p0").round.own;
  expect(own.abilities.find(({ id }) => id === 1).cost).toBe(shieldCost);
  expect(own.abilities.find(({ id }) => id === 4).cost).toBe(safeCost);
  const request = { ability: 1, requestId: "shield" };
  expect(action("p0", "purchase", request)).toEqual({ ok: true });
  expect(action("p0", "purchase", request)).toEqual({ ok: true });
  expect(match.view("p0").points).toBe(4 - shieldCost);
  const safePurchase = action("p0", "purchase", { ability: 4 });
  expect(safePurchase).toEqual(event === 25 ? { error: "INSUFFICIENT_POINTS" } : { ok: true });
  expect(match.view("p0").points).toBe(closing);
});

it("logs exact transaction details once in development and omits them from private snapshots", () => {
  const debug = vi.spyOn(console, "debug").mockImplementation(() => {});
  try {
    vi.stubEnv("NODE_ENV", "development");
    const { match, action, discussion } = game();
    const round = discussion();
    const purchase = { ability: 4, requestId: "safe-1" };
    action("p0", "purchase", purchase);
    action("p0", "purchase", purchase);
    const repeatPlan = vi.fn();
    expect(round.pointTransactions.commit(JSON.stringify(["purchase", "p0", "safe-1"]), repeatPlan).applied).toBe(false);
    expect(repeatPlan).not.toHaveBeenCalled();
    expect(debug).toHaveBeenCalledExactlyOnceWith("[points]", {
      roundId: round.id, transactionId: expect.any(String), playerId: "p0", reason: "SAFE ZONE",
      previousBalance: 3, change: -1, finalBalance: 2,
    });
    expect(match.view("p0").points).toBe(2);
    expect(JSON.stringify(match.view("p0"))).not.toContain("transactionId");
    vi.stubEnv("NODE_ENV", "production");
    action("p0", "purchase", { ability: 4 });
    expect(match.view("p0").points).toBe(1);
    expect(debug).toHaveBeenCalledTimes(1);
  } finally {
    debug.mockRestore();
    vi.unstubAllEnvs();
  }
});

it("settles Vault, quest rewards and high-risk rewards once and retains the resulting wallets", () => {
  const { match, action, advance, discussion } = game({ count: 5 });
  const round = discussion();
  expect(match.players.map(({ points }) => points)).toEqual([3, 3, 3, 3, 3]);
  match.player("p3").points = 5;
  round.states.get("p0").quest = quest(3);
  round.states.get("p3").quest = quest(3);
  round.states.get("p4").quest = quest(17, "p3");
  expect(action("p1", "purchase", { ability: 4 }).ok).toBe(true);
  expect(action("p3", "purchase", { ability: 6 }).ok).toBe(true);
  for (const key of ["p0", "p1", "p2"]) action(key, "select", { answerId: safe(round, true) });
  for (const key of ["p3", "p4"]) action(key, "select", { answerId: safe(round) });
  advance();
  expect(match.state).toBe("REVEAL");
  expect(match.players.map(({ points }) => points)).toEqual([6, 1, 3, 2, 2]);
  expect(match.view("p0").round.own.ledger.map(({ amount }) => amount)).toEqual([3, 1, -1]);
  expect(match.view("p3").round.own.ledger).toEqual([{ amount: -2, label: "POINT VAULT" }, { amount: -1, label: "Survival cost" }]);
  expect(match.view("p3").round.own.notices).toEqual(["Point Vault blocked a quest deduction."]);
  expect(match.view("p4").round.own.notices).toEqual([]);
  round.finish();
  advance();
  expect(match.view("p3")).toMatchObject({ points: 2, round: { number: 2, own: { vault: false, ledger: [] } } });
  expect(match.players.map(({ points }) => points)).toEqual([6, 1, 3, 2, 2]);
});

it("does not publish or partially apply settlement when a closing balance fails validation", () => {
  const { match, action, discussion } = game();
  const round = discussion();
  round.states.get("p0").quest = quest(3);
  action("p0", "select", { answerId: safe(round) });
  action("p1", "select", { answerId: safe(round, true) });
  match.player("p1").points = Number.MAX_SAFE_INTEGER;
  expect(() => round.finish()).toThrow("Invalid match balance");
  expect(match.state).toBe("DISCUSSION");
  expect(match.view("p0")).toMatchObject({ points: 3, round: { own: { questOutcome: null, ledger: [] } } });
  expect(round.settled).toBe(false);
  match.player("p1").points = 3;
  round.finish();
  expect(match.player("p0").points).toBe(2);
  expect(match.player("p1").points).toBe(3);
});

it("charges survivors exactly once after a 3 PT quest reward and publishes bankruptcy without wallet details", () => {
  const { match, action, advance, discussion } = game({ voices: loadVoices() });
  const round = discussion();
  const shared = safe(round);
  const different = round.category.answers.find(({ id }) => id !== shared && id !== round.threats.ai.id &&
    id !== round.threats.killer?.id && !round.threats.high.includes(id)).id;
  match.player("p1").points = 1;
  match.player("p2").points = 0;
  match.player("p3").points = 0;
  round.states.get("p3").quest = quest(3);
  for (const key of ["p0", "p1", "p3"]) action(key, "select", { answerId: shared });
  action("p2", "select", { answerId: different });
  expect(match.view("p0")).toMatchObject({ survivalCost: 1, points: 3, round: { own: { ledger: [] } } });
  expect(match.view("p0").round).not.toHaveProperty("bankruptcyCount");
  advance();
  round.finish();
  expect(match.players.map(({ points, alive }) => [points, alive])).toEqual([[2, true], [0, true], [-1, false], [2, true]]);
  const spectator = match.view("spectator");
  expect(spectator.round).toMatchObject({ bankruptcyCount: 1, results: expect.arrayContaining([{ key: "p2", answer: expect.any(String), reason: "BANKRUPTCY" }]) });
  expect(spectator.round).not.toHaveProperty("own");
  expect(spectator).not.toHaveProperty("points");
  expect(spectator.roster.every((player) => !("points" in player))).toBe(true);
  const cues = match.view("p1").voiceCues.filter(({ name }) => name.startsWith("elimination-") && name !== "elimination-0");
  expect(cues).toHaveLength(1);
  expect(spectator.round.eliminationAudio.name).toBe(cues[0].name);
  expect(match.view("p2").round.own.ledger).toEqual([{ amount: -1, label: "Survival cost" }]);
  expect(match.view("p3").round.own.ledger).toEqual([
    { amount: 3, label: "Quest reward" }, { amount: -1, label: "Survival cost" },
  ]);
});

it.each([3, 7, 32])("failure of high-value quest %i only leaves the routine survival cost", (id) => {
  const { match, action, advance, discussion } = game();
  const round = discussion();
  round.states.get("p0").quest = quest(id, "p1", "p2");
  action("p0", "select", { answerId: safe(round) });
  advance();
  expect(match.view("p0")).toMatchObject({ points: 2, round: { own: {
    questOutcome: "failed", ledger: [{ amount: -1, label: "Survival cost" }],
  } } });
});

it("still eliminates a failed mandatory quest and charges only the surviving players", () => {
  const { match, action, advance, discussion } = game({ tune: (rules) => { rules.abilities[3].enabled = false; } });
  const round = discussion();
  round.states.get("p0").quest = quest(34);
  for (const { key } of match.players) action(key, "select", { answerId: safe(round) });
  advance();
  expect(match.player("p0")).toMatchObject({ points: 3, alive: false });
  expect(match.view("p0").round.own).toMatchObject({ questOutcome: "failed", ledger: [] });
  expect(round.results[0].reason).toBe("ELIMINATED");
  expect(round.bankruptcyCount).toBe(0);
});

it.each([[1, 3, "AI SHIELD"], [6, 2, "POINT VAULT"], [3, 3, "SECOND CHANCE"]])(
  "ability %i cannot prevent bankruptcy after an affordable purchase", (id, price, label) => {
    const { match, action, advance, discussion } = game();
    const round = discussion();
    match.player("p0").points = price;
    for (const key of ["p1", "p2", "p3"]) action(key, "select", { answerId: safe(round) });
    if (id === 3) {
      action("p0", "select", { answerId: round.threats.ai.id });
      advance();
      expect(match.state).toBe("RESCUE_OFFER");
    }
    expect(action("p0", "purchase", { ability: id })).toEqual({ ok: true });
    expect(match.player("p0").points).toBe(0);
    expect(action("p0", "select", { answerId: id === 1 ? round.threats.ai.id : safe(round) })).toEqual({ ok: true });
    advance();
    if (id === 3) expect(action("p0", "lock")).toEqual({ ok: true });
    expect(match.state).toBe("REVEAL");
    expect(round.results[0].reason).toBe("BANKRUPTCY");
    expect(match.view("p0").round.own.ledger).toEqual([{ amount: -price, label }, { amount: -1, label: "Survival cost" }]);
    expect(action("p0", "purchase", { ability: 3 })).toHaveProperty("error");
  },
);

it.each([2, 25, 26, 37])("collects the full survival cost under event %i", (event) => {
  const { match, action, advance, discussion } = game({ event });
  const round = discussion();
  expect(round.eventId).toBe(event);
  const target = event === 2 ? [...round.states.values()].find(({ shield }) => shield).key : "p0";
  match.player(target).points = 0;
  for (const { key } of match.players) action(key, "select", { answerId: safe(round) });
  advance();
  expect(round.results.find(({ key }) => key === target).reason).toBe("BANKRUPTCY");
  expect(match.view(target).round.own.ledger).toEqual([{ amount: -1, label: "Survival cost" }]);
});

it("charges surviving players even after Blackout cancels their quests", () => {
  const { match, action, advance, discussion } = game({ tune: (rules) => { rules.general.startingPoints = 7; } });
  expect(match.state).toBe("BRIEFING");
  expect(action("p0", "purchase", { ability: 9 })).toEqual({ ok: true });
  expect(match.view("p0").round.own.questOutcome).toBe("cancelled");
  const round = discussion();
  for (const { key } of match.players) action(key, "select", { answerId: safe(round) });
  advance();
  expect(round.results[0].reason).toBe("BANKRUPTCY");
  expect(match.view("p0").round.own.ledger).toEqual([{ amount: -7, label: "BLACKOUT" }, { amount: -1, label: "Survival cost" }]);
});

it("charges once when Second Thoughts extends the answer window", () => {
  const { match, action, advance, discussion } = game({ event: 23 });
  const round = discussion();
  action("p0", "select", { answerId: round.threats.ai.id });
  advance();
  expect(match.state).toBe("SECOND_THOUGHTS");
  expect(match.view("p0")).toMatchObject({ points: 3, round: { own: { ledger: [] } } });
  for (const { key } of match.players) action(key, "select", { answerId: safe(round) });
  advance();
  round.finish();
  expect(match.view("p0")).toMatchObject({ points: 2, round: { own: { ledger: [{ amount: -1, label: "Survival cost" }] } } });
});

it.each([0, 1, 2])("bankruptcy leaves %i survivors for match progression", (count) => {
  const { match, action, advance, discussion } = game();
  const round = discussion();
  for (const [index, player] of match.players.entries()) {
    player.points = Number(index < count);
    action(player.key, "select", { answerId: safe(round) });
  }
  advance();
  expect(round.bankruptcyCount).toBe(4 - count);
  advance();
  if (count === 2) {
    expect(match.state).toBe("FINAL_COUNTDOWN");
    expect(Object.keys(match.view("p0").finale.scores)).toEqual(["p0", "p1"]);
    expect(match.players.filter(({ alive }) => alive).map(({ key, points }) => [key, points])).toEqual([["p0", 0], ["p1", 0]]);
  } else expect(match.result).toMatchObject(count === 0 ? { kind: "NO_WINNER", keys: [] } : { kind: "WIN", keys: ["p0"] });
});

it.each([[true, 4], [false, 0]])("honors survival cost settings (enabled %s)", (enabled, opening) => {
  const { match, action, advance, discussion } = game({ tune: (rules) => {
    rules.survivalCostEnabled = enabled;
    rules.survivalCostPerRound = 4;
  } });
  const round = discussion();
  match.player("p0").points = opening;
  for (const { key } of match.players) action(key, "select", { answerId: safe(round) });
  if (enabled) expect(match.view("p0").survivalCost).toBe(4);
  else expect(match.view("p0")).not.toHaveProperty("survivalCost");
  advance();
  expect(match.player("p0")).toMatchObject({ points: 0, alive: true });
  expect(match.view("p0").round.own.ledger).toEqual(enabled ? [{ amount: -4, label: "Survival cost" }] : []);
});

it("lets departure compensation fund the survival charge and preserves it on repeat resolution", () => {
  const { match, action, advance, discussion } = game();
  const round = discussion();
  match.player("p0").points = 0;
  round.states.get("p0").quest = quest(5, "p1");
  match.forfeit("p1");
  expect(match.player("p0").points).toBe(1);
  for (const key of ["p0", "p2", "p3"]) action(key, "select", { answerId: safe(round) });
  advance();
  round.finish();
  expect(match.player("p0")).toMatchObject({ points: 0, alive: true });
  expect(match.view("p0").round.own).toMatchObject({ questOutcome: "cancelled", ledger: [
    { amount: 1, label: "Quest target left" }, { amount: -1, label: "Survival cost" },
  ] });
});

it("revives a bankrupt player at zero without reporting a point reward", () => {
  const { match, action, advance, discussion } = game({ event: 1 });
  const round = discussion();
  match.player("p0").points = 0;
  for (const { key } of match.players) action(key, "select", { answerId: safe(round) });
  advance();
  expect(match.player("p0")).toMatchObject({ alive: false, points: -1 });
  advance();
  advance();
  advance();
  expect(match.state).toBe("BRIEFING");
  expect(match.player("p0")).toMatchObject({ alive: true, points: 0, pointRewardRevision: 0 });
  expect(match.view("p0").round.own.ledger).toEqual([]);
});

it("retains a spent wallet through elimination and revival and replays the old purchase without charging", () => {
  const { match, action, advance, discussion } = game({ event: 1 });
  const round = discussion();
  const request = { roundId: round.id, window: "discussion", ability: 2, requestId: "saved-intel" };
  expect(action("p0", "purchase", request).ok).toBe(true);
  action("p0", "select", { answerId: round.threats.ai.id });
  for (const key of ["p1", "p2", "p3"]) action(key, "select", { answerId: safe(round) });
  advance();
  expect(match.player("p0")).toMatchObject({ alive: false, points: 2 });
  expect(action("p0", "purchase", request).ok).toBe(true);
  advance();
  expect(match.view("p0").points).toBe(2);
  advance();
  advance();
  expect(match.player("p0")).toMatchObject({ alive: true, points: 2 });
  expect(match.view("p0").round.own).toMatchObject({ intel: undefined, ledger: [] });
  expect(action("p0", "purchase", request).ok).toBe(true);
  expect(match.view("p0").points).toBe(2);
});

it("cancels a stale rescue offer when its mandatory quest target departs", () => {
  const { match, action, advance, discussion } = game();
  const round = discussion();
  round.states.get("p0").quest = quest(35, "p1");
  action("p0", "select", { answerId: safe(round) });
  action("p1", "select", { answerId: safe(round, true) });
  advance();
  expect(match.view("p0").round.own.rescueOffered).toBe(true);
  match.forfeit("p1");
  expect(match.view("p0")).toMatchObject({ points: 4, round: { own: { rescueOffered: false, questOutcome: "cancelled" } } });
  expect(action("p0", "purchase", { ability: 3 }).error).toBe("ABILITY_CLOSED");
  expect(match.view("p0").points).toBe(4);
  expect(match.view("p1")).not.toHaveProperty("points");
  expect(match.view("p1").round).not.toHaveProperty("own");
});

it("does not charge a reroll whose only alternative requires a rescue the buyer could no longer afford", () => {
  const { match, action, discussion } = game({ tune: (rules) => {
    rules.general.startingPoints = 6;
    for (const [id, entry] of Object.entries(rules.quests)) entry.enabled = ["1", "30"].includes(id);
  } });
  const round = discussion();
  round.states.get("p0").quest = quest(1);
  expect(action("p0", "purchase", { ability: 5 }).error).toBe("QUEST_UNAVAILABLE");
  expect(match.view("p0")).toMatchObject({ points: 6, round: { own: { quest: { id: 1 }, ledger: [] } } });
  match.player("p0").points = 7;
  expect(action("p0", "purchase", { ability: 5 }).ok).toBe(true);
  expect(match.view("p0")).toMatchObject({ points: 3, round: { own: { quest: { id: 30 } } } });
});

it("assigns a feasible Contractor choice with all purchases disabled", () => {
  const { match, advance, action } = game({ event: 37, tune: (rules) => {
    for (const [id, entry] of Object.entries(rules.quests)) entry.enabled = Number(id) === 31;
  } });
  advance();
  advance();
  const { round } = match.view("p0");
  expect(round.own.quest.id).toBe(31);
  expect(round.own.quest.choices[0]).not.toBe(match.round.threats.ai.id);
  expect(round.own.abilities.every(({ reason }) => reason === "ABILITY_DISABLED")).toBe(true);
  expect(action("p0", "purchase", { ability: 9 }).error).toBe("ABILITY_DISABLED");
});
