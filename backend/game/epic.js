import { pick, sample } from "./random.js";
import { LIMIT } from "./settings.js";

export const EPIC_CHANCE = 0.10;
export const EPIC_ANSWER_MS = 15_000;
export const EPIC_SIDES = Object.freeze(["A", "B"]);

export function planEpicRound(catalog, used, previous, rng) {
  const bounds = { min: 2, max: LIMIT };
  let eligible = catalog.eligible(bounds, used);
  if (!eligible.length) {
    const all = catalog.eligible(bounds, new Set());
    const fresh = all.filter(({ id }) => id !== previous);
    eligible = fresh.length ? fresh : all;
  }
  if (!eligible.length) return null;
  const authored = eligible.filter(({ fixture }) => !fixture);
  const category = pick(authored.length ? authored : eligible, rng);
  const answers = sample(category.answers, 2, rng);
  const choices = Object.fromEntries(EPIC_SIDES.map((side, index) => [side, answers[index]]));
  return { category, bounds, choices };
}

export function resolveEpicRound(round, rng, quit) {
  const totals = { A: 0, B: 0 };
  const rows = round.entrants.map((key) => {
    if (quit(key)) return { key, reason: "FORFEIT" };
    const side = round.drafts.get(key)?.text;
    if (!side) return { key, reason: "EMPTY_ANSWER" };
    if (!Object.hasOwn(round.epicChoices, side)) return { key, reason: "INVALID_ANSWER" };
    totals[side]++;
    return { key, side, answer: round.epicChoices[side] };
  });
  const tied = totals.A > 0 && totals.A === totals.B;
  const winner = tied ? pick(EPIC_SIDES, rng) : totals.A === totals.B ? null : totals.A > totals.B ? "A" : "B";
  for (const row of rows) {
    if (row.side && row.side !== winner) row.reason = tied ? "EPIC_LOST_FLIP" : "EPIC_MINORITY";
  }
  return { totals, tied, winner, rows };
}
