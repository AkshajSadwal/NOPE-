import source from "./event-copy.json" with { type: "json" };
import { categoryPair, exactCategory, planCategory } from "./categories.js";
import { pick, sample } from "./random.js";
import { LIMIT } from "./settings.js";

export const SECOND_THOUGHTS = 23;
export const DANGEROUS_ALLIANCE = 24;

const stages = [
  "roster", "collision", "collision", "category", "category", "input", "timer",
  "timer", "ai", "information", "input", "prediction", "ai", "information",
  "post-validation", "validation", "timer", "post-collision-vote", "input",
  "category-vote", "outcome", "ai",
  "post-input", "collision",
];
export const events = source.events.map((event, i) => ({
  ...event,
  version: 1,
  stage: stages[i],
  capOverride: event.id === 4 || event.id === 5,
  shrinkOverride: event.id === 4,
}));

export const smallerCategoryNotice = source.tie;

function alliancePossible(match, base, roster, settings) {
  const { id, count } = base.category;
  // A single AI answer takes one slot from the survivor pool unless a player has inherited immunity.
  const protectedSlot = roster.some(({ aiImmunityRound }) => aiImmunityRound === match.number);
  const maximum = Math.min(roster.length, count - 1 + Number(protectedSlot));
  const next = { catalog: match.catalog, number: match.number + 1, previous: count,
    earlyBrutal: base.earlyBrutal, used: new Set([...match.used, id]) };
  for (let survivors = 2; survivors <= maximum; survivors++) {
    if (!planCategory(next, survivors, settings, () => 0).error) return true;
  }
  return false;
}

export function selectEvent(match, base, roster, settings, rng, forcedId) {
  const revivable = match.players.filter((player) => !player.alive && !player.quit);
  const revival = revivable.length ? planCategory(match, roster.length + 1, settings, rng) : null;
  const pairs = categoryPair(base.eligible, rng);
  const count = base.category.count;
  const reduced = count - Math.max(1, Math.ceil(count / 10));
  const smaller = reduced >= 1 ? exactCategory(match, reduced, rng) : null;
  const larger = Array.from({ length: 9 }, (_, i) => {
    const requested = count + i + 2;
    return requested <= LIMIT ? exactCategory(match, requested, rng) : null;
  });

  const reasons = {
    1: !revival || revival.error ? "NO_FEASIBLE_REVIVAL" : null,
    4: base.phase === "brutal" && match.brutalBonus
      ? "BRUTAL_BONUS_ALREADY_USED"
      : larger.some((category) => !category) ? "BONUS_RANGE_UNAVAILABLE" : null,
    5: smaller ? null : "REDUCED_COUNT_UNAVAILABLE",
    9: count < 2 ? "NEEDS_TWO_ANSWERS" : null,
    10: count < 2 ? "NEEDS_TWO_ANSWERS" : null,
    12: count < 2 ? "NO_SHRINKING_SUCCESSOR_IF_JACKPOTS_SURVIVE" : null,
    20: pairs ? null : "NEEDS_TWO_CATEGORIES",
    22: count < 3 ? "NEEDS_THREE_ANSWERS" : null,
    [DANGEROUS_ALLIANCE]: alliancePossible(match, base, roster, settings) ? null : "NO_FEASIBLE_FOLLOWING_ROUND",
  };
  const candidates = events.filter(({ id }) => !reasons[id] && (settings.enabledEventIds?.includes(id) ?? true));
  const forced = candidates.find(({ id }) => id === forcedId);
  const event = forced ?? pick(candidates, rng);
  const plan = { event, candidates: candidates.map(({ id }) => id), reasons, category: base.category, base };
  switch (event?.id) {
    case 1: return { ...plan, base: revival, category: revival.category, role: pick(revivable, rng).key };
    case 2:
    case 6:
    case DANGEROUS_ALLIANCE: return { ...plan, role: pick(roster, rng).key };
    case 4: return { ...plan, category: pick(larger, rng), baseCount: count };
    case 5: return { ...plan, category: smaller, baseCount: count };
    case 20: return { ...plan, pairs };
    default: return plan;
  }
}

export function setupInput(round, rng) {
  const id = round.event?.id;
  const answers = round.category.answers;
  round.ai = [];
  round.params.exclusions = id === 22 ? sample(answers, 2, rng) : [];
  if (id === 3) round.params.trap = pick(answers, rng);
  if (id === 19) {
    round.params.spy = Object.fromEntries(round.entrants.map((key) => [
      key, pick(round.entrants.filter((other) => other !== key), rng),
    ]));
  }
  if (id === 13 || id === 15) return;
  const choices = answers.filter((answer) => !round.params.exclusions.includes(answer));
  round.ai = sample(choices, id === 9 ? 2 : 1, rng);
  if (id === 10) round.params.leak = pick(answers.filter((answer) => answer !== round.ai[0]), rng);
  if (id === 14) round.params.initial = [...round.ai[0].text][0];
}

export function jackpot(ballots, count) {
  const guesses = [...ballots];
  const closest = Math.min(...guesses.map(([, guess]) => Math.abs(guess - count)));
  return guesses.filter(([, guess]) => Math.abs(guess - count) === closest).map(([key]) => key);
}

export function voteWinner(targets, ballots, rng) {
  const counts = new Map(targets.map((target) => [target, 0]));
  for (const vote of ballots.values()) if (counts.has(vote)) counts.set(vote, counts.get(vote) + 1);
  const highest = Math.max(...counts.values());
  const leaders = targets.filter((target) => counts.get(target) === highest);
  return { winner: pick(leaders, rng), tied: leaders.length > 1, counts: Object.fromEntries(counts) };
}
