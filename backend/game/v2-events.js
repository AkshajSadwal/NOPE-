import { events } from "../../shared/v2-rules.js";
import { categoryPair } from "./categories.js";
import { pick, sample, weighted } from "./random.js";
import { LIMIT } from "./settings.js";

const byPool = (choices, rng) => {
  const authored = choices.filter(({ fixture }) => !fixture);
  return pick(authored.length ? authored : choices, rng);
};
export const firstCharacter = (answer) => Array.from(answer.text)[0]?.toUpperCase();

export function planStandardRound(match, players) {
  const { rules, settings, rng } = match;
  const [min, max] = rules.difficulty[Math.min(match.number, rules.difficulty.length) - 1];
  const bounds = { min, max };
  const pool = match.catalog.eligible({ min: rules.ai.minOptions, max: LIMIT }, new Set());
  if (!pool.length) return null;
  const available = pool.filter(({ id }) => !match.used.has(id));
  const nearest = (choices) => {
    const distance = ({ count }) => Math.max(min - count, count - max, 0);
    const best = Math.min(...choices.map(distance));
    return choices.filter((category) => distance(category) === best);
  };
  const ordinary = nearest(available.length ? available : pool);
  const base = byPool(ordinary, rng);
  if (!settings.ordinaryEvents) return { bounds, category: base, candidates: [] };

  const mod = rules.modifiers;
  const choices = (filter) => {
    const fresh = available.filter(filter);
    return fresh.length ? fresh : pool.filter(filter);
  };
  const expanded = choices(({ count }) => count >= base.count + mod.expansionMin && count <= base.count + mod.expansionMax);
  const reduced = choices(({ count }) => count === Math.max(rules.ai.minOptions, base.count - Math.ceil(base.count * mod.squeezePercent / 100)) && count < base.count);
  const zeroSafe = choices(({ count }) => count >= rules.ai.minOptions + mod.freeAnswers);
  const pair = categoryPair(ordinary.length >= 2 ? ordinary : pool, rng);
  const revivable = match.players.filter(({ alive, quit }) => !alive && !quit);
  const killerPool = ordinary.filter(({ answers }) => new Set(answers.map(firstCharacter)).size < answers.length);
  const eligible = events.filter(({ id }) => (settings.enabledEventIds?.includes(id) ?? true) && rules.eventWeights[id] > 0 &&
    (id !== 1 || (players.length >= 3 && revivable.length)) && (id !== 4 || expanded.length) &&
    (id !== 5 || reduced.length) && (id !== 20 || pair) && (id !== 22 || zeroSafe.length));
  const forced = !match.forcedEventRound && eligible.find(({ id }) => id === match.forcedEvent);
  const alternatives = eligible.filter(({ id }) => id !== match.lastEventId);
  const event = forced || (eligible.length && rng() * 100 < rules.general.eventPercent
    ? weighted(alternatives.length ? alternatives : eligible, ({ id }) => rules.eventWeights[id], rng) : null);
  let category = base, revive = null;
  switch (event?.id) {
    case 1: revive = pick(revivable, rng).key; break;
    case 3: if (killerPool.length) category = byPool(killerPool, rng); break;
    case 4: {
      const count = pick([...new Set(expanded.map((item) => item.count))], rng);
      category = byPool(expanded.filter((item) => item.count === count), rng);
      break;
    }
    case 5: category = byPool(reduced, rng); break;
    case 20: category = null; break;
    case 22: category = byPool(nearest(zeroSafe), rng); break;
  }
  return { bounds, category, event: event || null, candidates: eligible.map(({ id }) => id), revive, forced: Boolean(forced),
    ballotOptions: event?.id === 20 ? pair : [] };
}

export function lockThreats(answers, ai, eventId, modifiers, rng) {
  const [a, b, ...excluded] = sample(answers, 2 + (eventId === 22 ? modifiers.freeAnswers : 0), rng);
  const high = [a.id, b.id];
  const zero = excluded.map(({ id }) => id);
  const low = answers.filter(({ id }) => !high.includes(id) && !zero.includes(id));
  const roll = rng() * 100;
  const chosen = roll < ai.highPercent ? a : roll < 2 * ai.highPercent ? b : pick(low, rng);
  const safe = answers.filter((answer) => answer !== chosen);
  const masked = safe.filter((answer) => answers.some((other) => answer !== other && firstCharacter(answer) === firstCharacter(other)));
  return {
    high, zero, ai: chosen, lowPercent: (100 - 2 * ai.highPercent) / low.length,
    killer: eventId === 3 ? pick(masked.length ? masked : safe, rng) : null,
    leak: eventId === 10 ? pick(safe, rng) : null,
  };
}
