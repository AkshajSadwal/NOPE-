import { z } from "zod";
import catalog from "./v2-catalog.json" with { type: "json" };
import { eventSpin } from "./event-spin.js";

export const { abilities, events, quests } = catalog;
export const questGroups = ["Cooperation", "Deception", "Point manipulation", "Individual", "Mandatory survival"];

export const defaultRules = {
  general: { startingPoints: 3, maxRounds: 11, epicPercent: 5, eventPercent: 100, earlyFinish: true },
  timing: { spin: eventSpin.durationMs, briefing: 15000, discussion: 90000, overtime: 30000, rescueOffer: 5000, rescueAnswer: 15000, results: 10000 },
  ai: { highPercent: 25, minOptions: 5, reward: 1 },
  difficulty: [[18, 25], [15, 20], [12, 16], [10, 14], [9, 12], [8, 10], [7, 9], [6, 8], [5, 7], [5, 6], [5, 5]],
  abilities: Object.fromEntries(abilities.map(({ id, cost }) => [id, { enabled: true, cost }])),
  quests: Object.fromEntries(quests.map(({ id, reward, amount }) => [id, { enabled: true, weight: 1, reward, amount }])),
  questWeights: [35, 20, 20, 15, 10],
  departurePoints: 1,
  survivalCostEnabled: true,
  survivalCostPerRound: 1,
  eventWeights: Object.fromEntries(events.map(({ id }) => [id, 1])),
  modifiers: { blackoutIncrease: 1, expansionMin: 2, expansionMax: 10, squeezePercent: 10, cursed: 6700, extraBreath: 30000,
    sideEffect: 30000, timeThief: 10000, categoryVote: 15000, freeAnswers: 2, secondThoughts: 10000,
    inflation: 1, discount: 1, brokerCap: 3, taxTargets: 3, earlyBird: 15000 },
  finale: { winningScore: 3, question: 15000, cooldown: 2000, countdown: 3000, epicAnswer: 15000,
    add: [10, 999], multiply: [2, 19], divisor: [2, 15], quotient: [2, 20] },
};

const integer = (min, max) => z.int().min(min).max(max);
const money = integer(0, 1_000_000);
const weight = integer(0, 10_000);
const percent = integer(0, 100);
const ms = integer(1000, 600_000);
const range = (min, max) => z.tuple([integer(min, max), integer(min, max)]).refine(([a, b]) => a <= b);
const byId = (items, schema) => z.strictObject(Object.fromEntries(items.map((item) => [item.id, schema(item)])));

export const rulesSchema = z.strictObject({
  general: z.strictObject({ startingPoints: money, maxRounds: integer(1, 100), epicPercent: percent, eventPercent: percent,
    earlyFinish: z.boolean() }),
  // Keep accepting saved spin values from before the audio timeline became fixed.
  timing: z.strictObject({ spin: integer(3000, 15000).transform(() => eventSpin.durationMs),
    briefing: ms, discussion: ms, overtime: ms, rescueOffer: ms, rescueAnswer: ms, results: ms }),
  ai: z.strictObject({ highPercent: integer(3, 49), minOptions: integer(5, 80), reward: money }),
  difficulty: z.array(range(5, 80)).min(1).max(100),
  abilities: byId(abilities, () => z.strictObject({ enabled: z.boolean(), cost: integer(1, 1_000_000) })),
  // Accept old saved and imported quest settings, then discard the obsolete penalty.
  quests: byId(quests, ({ id, category }) => z.strictObject({ enabled: z.boolean(), weight, reward: category === 4 || category === 2 ? z.literal(0) : money,
    penalty: money.optional(), amount: id === 17 || id === 24 ? percent : money })
    .transform(({ enabled, weight, reward, amount }) => ({ enabled, weight, reward, amount }))),
  questWeights: z.tuple(Array.from({ length: 5 }, () => percent)).refine((weights) => weights.reduce((sum, item) => sum + item, 0) === 100),
  departurePoints: money,
  survivalCostEnabled: z.boolean().default(defaultRules.survivalCostEnabled),
  survivalCostPerRound: money.min(1).default(defaultRules.survivalCostPerRound),
  eventWeights: byId(events, () => weight),
  modifiers: z.strictObject({ blackoutIncrease: money, expansionMin: integer(1, 75), expansionMax: integer(1, 75),
    squeezePercent: integer(1, 99), cursed: ms, extraBreath: ms, sideEffect: ms, timeThief: ms, categoryVote: ms,
    freeAnswers: integer(1, 10), secondThoughts: ms, inflation: money, discount: money, brokerCap: money,
    taxTargets: integer(1, 19), earlyBird: ms }),
  finale: z.strictObject({ winningScore: integer(1, 30), question: ms, cooldown: ms, countdown: ms, epicAnswer: ms,
    add: range(10, 999), multiply: range(1, 99), divisor: range(1, 99), quotient: range(1, 99) }),
}).refine(({ ai, timing, modifiers, finale, questWeights, quests: configured }) =>
  (100 - 2 * ai.highPercent) / (ai.minOptions - 2) < ai.highPercent &&
  modifiers.expansionMin <= modifiers.expansionMax && modifiers.sideEffect < timing.discussion &&
  modifiers.timeThief < timing.discussion && finale.cooldown < finale.question &&
  quests.some(({ id, category, minimumPlayers, targets }) => configured[id].enabled && configured[id].weight > 0 &&
    questWeights[category] > 0 && minimumPlayers <= 3 && targets === 0 && [1, 2, 3, 4, 8, 9, 13, 28, 29, 31, 33, 34, 37, 40].includes(id)));

export function snapshotRules(rules) {
  const freeze = (value) => {
    if (value && typeof value === "object") {
      Object.values(value).forEach(freeze);
      Object.freeze(value);
    }
    return value;
  };
  return freeze(rulesSchema.parse(rules));
}
