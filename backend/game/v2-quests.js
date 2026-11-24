import { quests } from "../../shared/v2-rules.js";
import { pick, sample, weighted } from "./random.js";

const templates = new Map(quests.map((quest) => [quest.id, quest]));
const riskQuests = new Set([24, 25, 26, 32, 38, 39]);
const percentage = (amount, percent, up = false) => Number((BigInt(amount) * BigInt(percent) + (up ? 99n : 0n)) / 100n);

function checkedBalance(next) {
  if (!Number.isSafeInteger(next) || next < 0) throw new RangeError("Invalid match balance");
  return next;
}

export function ownPoints(player, state, amount, label) {
  if (!amount) return;
  player.points = checkedBalance(player.points + amount);
  state.ledger.push({ amount, label });
}

export function postPoints(entries) {
  const balances = new Map();
  for (const [player, , amount] of entries) {
    balances.set(player, checkedBalance((balances.get(player) ?? player.points) + amount));
  }
  for (const [player, points] of balances) player.points = points;
  for (const [, state, amount, label] of entries) if (amount) state.ledger.push({ amount, label });
}

export function assignQuest(match, round, player, excluded = null, balance = player.points) {
  const { rules, rng } = match;
  const id = round.event?.id;
  const others = match.players.filter((other) => other.alive && !other.quit && other.key !== player.key);
  const playedPrevious = player.lastRound === round.number - 1;
  const previousPartners = playedPrevious ? others.filter((other) => player.lastMatches.includes(other.key)) : [];
  const { high, ai, killer } = round.threats;
  const possible = round.category.answers.filter((answer) => answer !== ai && answer !== killer);
  const incoming = id === 34 ? others.reduce((total, other) =>
    total + Math.min(other.points, rules.modifiers.brokerCap - (round.states.get(other.key)?.outgoing ?? 0)), 0) : 0;
  const canBuyRetry = ![33, 37].includes(id) && rules.abilities[3].enabled && balance + incoming >= round.cost(3);
  let eligible = quests.filter((quest) => {
    const tuning = rules.quests[quest.id];
    if (quest.id === excluded || !tuning.enabled || !tuning.weight || !rules.questWeights[quest.category] ||
        quest.minimumPlayers > others.length + 1 || (quest.id === 16 && !previousPartners.length) ||
        (id === 16 && riskQuests.has(quest.id))) return false;
    if (quest.id === 30 && !canBuyRetry) return false;
    if ([24, 25, 38].includes(quest.id)) return possible.some((answer) => high.includes(answer.id));
    if ([26, 39].includes(quest.id)) return possible.some((answer) => !high.includes(answer.id));
    return true;
  });
  const alternatives = eligible.filter((quest) => quest.id !== player.lastQuest);
  if (playedPrevious && alternatives.length && excluded === null) eligible = alternatives;
  const group = weighted([...new Set(eligible.map(({ category }) => category))], (category) => rules.questWeights[category], rng);
  const template = weighted(eligible.filter(({ category }) => category === group), ({ id }) => rules.quests[id].weight, rng);
  if (!template) return null;
  const targets = sample(template.id === 16 ? previousPartners : others, template.targets, rng).map(({ key }) => key);
  let choices = [];
  if (template.id === 31) choices = [pick(possible, rng).id];
  if (template.id === 40) {
    choices = sample(round.category.answers, 2, rng);
    if (!choices.some((answer) => possible.includes(answer))) choices[1] = pick(possible, rng);
    choices = choices.map(({ id }) => id);
  }
  return { id: template.id, targets, choices };
}

export function questView(quest, rules) {
  if (!quest) return null;
  const { title, objective, effect, category } = templates.get(quest.id);
  const { reward, penalty, amount } = rules.quests[quest.id];
  return { ...quest, targets: [...quest.targets], choices: [...quest.choices], title, objective, effect, category, reward, penalty, amount };
}

export const mandatory = (quest) => quest && templates.get(quest.id).category === 4;

export function questSatisfied(round, state, answers, survivors, rules) {
  const { quest, key } = state;
  const own = answers.get(key);
  if (!quest || !own) return false;
  const others = [...answers].filter(([other, answer]) => other !== key && answer);
  const matched = others.filter(([, answer]) => answer === own);
  const match = (target) => answers.get(target) === own;
  const avoid = (target) => Boolean(answers.get(target)) && !match(target);
  const alive = survivors.has(key);
  const high = round.threats.high.includes(own);
  const [a, b] = quest.targets;
  switch (quest.id) {
    case 1: case 18: case 33: return matched.length > 0;
    case 2: case 37: return matched.length === 1;
    case 3: return matched.length === 2;
    case 4: case 13: {
      const counts = new Map();
      for (const answer of answers.values()) if (answer) counts.set(answer, (counts.get(answer) ?? 0) + 1);
      return quest.id === 4 ? matched.length > 0 && counts.get(own) === Math.max(...counts.values())
        : counts.get(own) === Math.min(...counts.values());
    }
    case 5: case 17: case 20: case 21: case 35: return match(a);
    case 6: return match(a) && alive && survivors.has(a);
    case 7: case 23: return match(a) && match(b);
    case 8: return matched.length + 1 >= Math.ceil(answers.size / 2);
    case 9: case 34: return matched.length === 0;
    case 10: case 16: case 22: case 36: return avoid(a);
    case 11: return match(a) && avoid(b);
    case 12: return match(a) && matched.length === 1;
    case 15: return avoid(a) && avoid(b) && matched.length > 0;
    case 19: return matched.length >= 2;
    case 24: return match(a) && high && alive;
    case 25: return high && alive;
    case 26: return !high && alive;
    case 27: return !state.usedAbility && alive;
    case 28: return !state.changed && alive;
    case 29: return state.selectedAt <= round.discussionStarted + rules.modifiers.earlyBird;
    case 30: return state.retryUntil > 0 && alive;
    case 31: return quest.choices.includes(own) && alive;
    case 32: return high && !state.usedAbility && matched.length > 0;
    case 38: return high;
    case 39: return !high;
    case 40: return quest.choices.includes(own);
    default: return false;
  }
}

export function settleQuests(match, round, answers, survivors, mandatoryFulfilled) {
  const { rules, rng } = match;
  // Compute against temporary wallets and ledgers. Any invalid closing balance aborts the entire settlement.
  const players = new Map(match.players.filter(({ key }) => answers.has(key)).map(({ key, points }) => [key, { points }]));
  const states = [...round.states.values()].filter(({ key }) => answers.has(key))
    .map((state) => ({ ...state, ledger: [], notices: [] }));
  const byKey = new Map(states.map((state) => [state.key, state]));
  const credits = [];
  const credit = (key, amount, label) => { if (amount && answers.has(key)) credits.push([key, amount, label]); };
  const withdraw = (victim, amount, recipient) => {
    const state = byKey.get(victim);
    if (state.vault) {
      state.notices.push("Point Vault blocked a quest deduction.");
      return;
    }
    const player = players.get(victim);
    const taken = Math.min(player.points, amount);
    ownPoints(player, state, -taken, "Quest deduction");
    if (taken) state.notices.push("Another player’s quest deducted " + taken + " PT.");
    if (recipient) credit(recipient, taken, "Quest transfer");
  };

  for (const state of states) {
    const { quest, key } = state;
    if (quest) {
      const tuning = rules.quests[quest.id];
      const fulfilled = mandatory(quest) ? mandatoryFulfilled.has(key) : questSatisfied(round, state, answers, survivors, rules);
      state.questOutcome = fulfilled ? "fulfilled" : "failed";
      if (fulfilled) {
        credit(key, tuning.reward, "Quest reward");
        if (quest.id === 6) credit(quest.targets[0], tuning.reward, "Bodyguard reward");
      } else {
        const player = players.get(key);
        ownPoints(player, state, -Math.min(player.points, tuning.penalty), "Quest failure");
      }
    }
    if (survivors.has(key) && !state.usedAbility && round.threats.high.includes(answers.get(key))) credit(key, rules.ai.reward, "High-risk answer");
  }

  for (const state of states.sort((a, b) => a.lock - b.lock)) {
    const { quest, key } = state;
    if (!quest || state.questOutcome !== "fulfilled" || templates.get(quest.id).category !== 2) continue;
    const matched = [...answers].filter(([other, answer]) => other !== key && answer === answers.get(key)).map(([other]) => other);
    const [a, b] = quest.targets;
    const { amount } = rules.quests[quest.id];
    switch (quest.id) {
      case 17: withdraw(a, percentage(players.get(a).points, amount), key); break;
      case 18: withdraw(pick(matched, rng), amount, key); break;
      case 19: for (const other of matched.slice(0, rules.modifiers.taxTargets)) withdraw(other, amount, key); break;
      case 20: withdraw(a, amount); break;
      case 21: withdraw(a, amount, b); break;
      case 22: withdraw(a, amount, key); break;
      case 23: for (const other of quest.targets) withdraw(other, amount, key); break;
      case 24: withdraw(a, percentage(players.get(a).points, amount, true), key); break;
    }
  }
  for (const [key, amount, label] of credits) ownPoints(players.get(key), byKey.get(key), amount, label);
  for (const { key, questOutcome, ledger, notices } of states) {
    match.player(key).points = players.get(key).points;
    const state = round.states.get(key);
    state.questOutcome = questOutcome;
    state.ledger.push(...ledger);
    state.notices.push(...notices);
  }
}
