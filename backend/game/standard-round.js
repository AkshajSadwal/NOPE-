import { abilities } from "../../shared/v2-rules.js";
import { categoryView } from "./categories.js";
import { announcementTimeline, eliminationTimeline, selectionTimeline } from "./presentation.js";
import { pick, seeded } from "./random.js";
import { firstCharacter, lockThreats } from "./v2-events.js";
import { assignQuest, mandatory, questSatisfied, questView, settleQuests } from "./v2-quests.js";
import { PointTransactions } from "./point-transactions.js";

const monitorPhases = new Set(["DISCUSSION", "CHAT_ONLY", "CURSED"]);
const abilityNames = new Map(abilities.map(({ id, title }) => [id, title]));
const privatePurchases = { 1: "ability-ai-shield", 2: "ability-intel", 4: "ability-safe-zone",
  5: "ability-quest-reroll", 6: "ability-point-vault", 8: "ability-spy" };

export class StandardRound {
  constructor(match, plan) {
    this.match = match;
    this.id = match.id + "." + match.number;
    this.number = match.number;
    this.phase = match.number < 4 ? "normal" : match.number < 7 ? "hard" : "brutal";
    Object.assign(this, plan);
    this.states = new Map();
    this.pointTransactions = new PointTransactions(this);
    this.ballots = new Map();
    this.lockSequence = 0;
    this.blackoutOwner = null;
    this.extended = false;
    this.settled = false;
  }

  get eventId() { return this.event?.id; }
  get rules() { return this.match.rules; }

  start() {
    const { match, event, candidates, rules } = this;
    if (!event) return this.brief();
    this.selection = selectionTimeline(match.clock.now(), candidates, event.id,
      Math.floor(seeded(match.seed + ":selection:" + this.number)() * 2 ** 32), match.settings);
    this.announcement = announcementTimeline(this.selection.endsAt, event, match.settings);
    if (this.forced) match.forcedEventRound = this.number;
    match.lastEventId = event.id;
    match.transitionAt("EVENT_SELECTION", this.selection.endsAt, () => match.transitionAt(
      "EVENT_ANNOUNCEMENT", this.announcement.endsAt, () => {
        if (this.eventId !== 20) return this.brief();
        this.speak("category-vote-start", null, ["CATEGORY_VOTE"]);
        match.transition("CATEGORY_VOTE", rules.modifiers.categoryVote, () => {
          const totals = this.ballotOptions.map(({ id }) => [...this.ballots.values()].filter((vote) => vote === id).length);
          const most = Math.max(...totals);
          this.category = pick(this.ballotOptions.filter((_, index) => totals[index] === most), match.rng);
          this.brief();
        });
      }));
  }

  speak(name, to, phases, startBy) {
    return this.match.speak(name, to, { phases, roundId: this.id, startBy });
  }

  brief() {
    const { match, category, rules } = this;
    if (match.living().length < 3) return match.nextRound();
    if (this.revive) {
      const player = match.player(this.revive);
      if (!player.quit) {
        this.pointTransactions.restoreRevivedBalance(player.key);
        player.alive = true;
        this.speak("revived", player.key, ["BRIEFING", "DISCUSSION"]);
      }
    }
    const living = match.living();
    this.answers = new Map(category.answers.map((answer) => [answer.id, answer]));
    this.threats = lockThreats(category.answers, rules.ai, this.eventId, rules.modifiers, match.rng);
    const role = [2, 6].includes(this.eventId) ? pick(living, match.rng)?.key : null;
    this.cursed = this.eventId === 6 ? role : null;
    for (const player of living) {
      const watch = this.eventId === 19 ? pick(living.filter(({ key }) => key !== player.key), match.rng)?.key : null;
      this.states.set(player.key, { key: player.key, answer: null, selectedAt: null, changed: false, ready: false, lock: 0,
        quest: assignQuest(match, this, player), shield: this.eventId === 2 && role === player.key, watch,
        safe: [], ledger: [], notices: [], outgoing: 0, retryUntil: 0 });
      if (this.states.get(player.key).quest) this.speak("quest-briefing", player.key, ["BRIEFING"],
        match.clock.now() + rules.timing.briefing - 500);
    }
    this.speak(this.number === 1 ? "match-start" : "round-start", null, ["BRIEFING"]);
    match.used.add(category.id);
    match.transition("BRIEFING", rules.timing.briefing, () => this.openDiscussion());
  }

  openDiscussion() {
    const { match, rules } = this;
    const { extraBreath, sideEffect, timeThief } = rules.modifiers;
    this.discussionStarted = match.clock.now();
    this.discussionEnd = this.discussionStarted + rules.timing.discussion +
      (this.eventId === 7 ? extraBreath : this.eventId === 8 ? -sideEffect : 0);
    this.cutoff = this.discussionEnd - (this.eventId === 17 ? timeThief : 0);
    this.speak("discussion-start", null, ["DISCUSSION"]);
    this.scheduleDiscussion();
  }

  scheduleDiscussion() {
    this.match.transitionAt("DISCUSSION", this.cutoff, () => this.closeShared());
  }

  active() {
    return [...this.states.values()].filter(({ key }) => !this.match.player(key).quit);
  }

  lock(state) {
    if (!state.lock) state.lock = ++this.lockSequence;
  }

  maybeEarly() {
    if (this.match.state !== "DISCUSSION" || !this.rules.general.earlyFinish || this.eventId === 17) return;
    if (this.active().every(({ lock, ready }) => lock && ready)) this.closeShared();
  }

  closeShared() {
    const { match, rules } = this;
    const now = match.clock.now();
    if (this.eventId === 23 && this.active().some(({ answer }) => answer === this.threats.ai.id)) {
      match.transition("SECOND_THOUGHTS", rules.modifiers.secondThoughts, () => this.preliminary());
      return;
    }
    for (const state of this.active()) if (state.key !== this.cursed) this.lock(state);
    if (this.eventId === 17 && now < this.discussionEnd) {
      this.speak("answers-locked", null, ["CHAT_ONLY"]);
      match.transitionAt("CHAT_ONLY", this.discussionEnd, () => this.preliminary());
    }
    else if (this.cursed && !match.player(this.cursed).quit) match.transition("CURSED", rules.modifiers.cursed, () => this.preliminary());
    else this.preliminary();
  }

  snapshot() {
    return new Map(this.active().map(({ key, answer }) => [key, answer]));
  }

  reasons(answers, preserved = null) {
    const reasons = new Map();
    const possible = new Set(answers.keys());
    const fulfilled = new Set();
    for (const [key, answer] of answers) {
      const state = this.states.get(key);
      if (mandatory(state.quest) && (questSatisfied(this, state, answers, possible, this.rules) ||
          (preserved?.has(key) && this.firstAnswers.get(key) === answer))) fulfilled.add(key);
      if (!answer) reasons.set(key, "EMPTY_ANSWER");
      else if (answer === this.threats.killer?.id) reasons.set(key, "KILLER_WORD");
      else if (answer === this.threats.ai.id && !state.shield) reasons.set(key, "AI_COLLISION");
      else if (mandatory(state.quest) && !fulfilled.has(key)) reasons.set(key, "QUEST_FAILED");
    }
    return { reasons, fulfilled };
  }

  preliminary() {
    const { match, rules } = this;
    for (const state of this.active()) this.lock(state);
    this.firstAnswers = this.snapshot();
    const { reasons, fulfilled } = this.reasons(this.firstAnswers);
    this.initialFulfilled = fulfilled;
    this.updateRescueOffers(reasons);
    if (this.active().some((state) => this.hasRescueOffer(state))) {
      if (this.eventId !== 17) this.speak("answers-locked", null, ["RESCUE_OFFER", "RESCUE"]);
      match.transition("RESCUE_OFFER", rules.timing.rescueOffer, () => this.advanceRescue());
    } else this.finish();
  }

  updateRescueOffers(reasons) {
    for (const state of this.active()) {
      const reason = reasons.get(state.key);
      state.offered = Boolean(reason && reason !== "EMPTY_ANSWER" && this.available(3, state));
      if (this.hasRescueOffer(state) && !state.rescueSpoken) {
        state.rescueSpoken = true;
        this.speak("second-chance", state.key, ["RESCUE_OFFER"]);
      }
      if (!state.offered) this.match.cancelVoice("second-chance", state.key, this.id);
    }
  }

  hasRescueOffer(state) {
    return state.offered && !state.declined && !state.retryUntil && this.match.player(state.key).points >= this.cost(3);
  }

  lockExpiredRetries(now) {
    for (const state of this.active().filter(({ retryUntil, lock }) => retryUntil && !lock && retryUntil <= now)
      .sort((a, b) => a.retryUntil - b.retryUntil)) this.lock(state);
  }

  advanceRescue() {
    const now = this.match.clock.now();
    this.lockExpiredRetries(now);
    const waiting = this.active().filter(({ retryUntil, lock }) => retryUntil && !lock);
    if (waiting.length) this.match.transitionAt("RESCUE", Math.min(...waiting.map(({ retryUntil }) => retryUntil)), () => this.advanceRescue());
    else this.finish();
  }

  finish() {
    if (this.settled) return;
    const { match } = this;
    for (const state of this.active()) this.lock(state);
    const answers = this.snapshot();
    const { reasons, fulfilled } = this.reasons(answers, this.initialFulfilled);
    const survivors = new Set([...answers.keys()].filter((key) => !reasons.has(key)));
    const now = match.clock.now();
    const revealVoiceCutoff = now + Math.max(8500, this.rules.timing.results - 500);
    const settlement = settleQuests(match, this, answers, survivors, fulfilled);
    for (const key of settlement.value.bankrupt) {
      reasons.set(key, "BANKRUPTCY");
      survivors.delete(key);
    }
    this.bankruptcyCount = settlement.value.bankrupt.size;
    this.settled = true;
    this.results = [...answers].map(([key, answerId]) => {
      const player = match.player(key);
      const state = this.states.get(key);
      player.alive = survivors.has(key);
      player.lastRound = this.number;
      player.lastQuest = state.quest?.id ?? null;
      player.lastMatches = answerId ? [...answers].filter(([other, answer]) => other !== key && answer === answerId).map(([other]) => other) : [];
      const reason = reasons.get(key);
      if (settlement.applied) {
        const changes = settlement.entries.filter(({ playerId }) => playerId === key);
        if (state.questOutcome === "fulfilled") this.speak("quest-success", key, ["REVEAL"], revealVoiceCutoff);
        if (state.questOutcome === "failed") this.speak(mandatory(state.quest) ? "survival-quest-failed" : "quest-failed",
          key, ["REVEAL"], revealVoiceCutoff);
        if (changes.some(({ change, reason }) => change < 0 && reason !== "Survival cost"))
          this.speak("point-loss", key, ["REVEAL"], revealVoiceCutoff);
        if (changes.some(({ change }) => change > 0)) this.speak("point-reward", key, ["REVEAL"], revealVoiceCutoff);
      }
      return { key, answer: this.answers.get(answerId)?.text ?? null, reason: reason === "QUEST_FAILED" ? "ELIMINATED" : reason ?? null };
    });
    this.eliminationAudio = eliminationTimeline(now, reasons.size, match.settings.voices,
      seeded(match.seed + ":elimination-voice:" + this.number));
    if (this.eliminationAudio) match.speak(this.eliminationAudio.name, null, { at: this.eliminationAudio.startedAt,
      phases: ["REVEAL"], timeline: this.eliminationAudio });
    match.audit("round", { matchId: match.id, number: this.number, category: this.category.id, event: this.eventId ?? null,
      results: this.results });
    match.transitionAt("REVEAL", Math.max(now + this.rules.timing.results, this.eliminationAudio?.endsAt ?? now), () => match.nextRound());
  }

  depart(key) {
    if (this.settled) return;
    const affected = this.active().filter((state) => state.quest?.targets.includes(key));
    const compensation = this.pointTransactions.commit(JSON.stringify(["departure", key]), ({ add }) => {
      for (const state of affected) add(state.key, this.rules.departurePoints, "Quest target left");
    });
    if (!compensation.applied) return;
    this.ballots.delete(key);
    for (const state of affected) {
      state.quest = null;
      state.questOutcome = "cancelled";
      state.notices.push("Your quest was cancelled because a target left.");
      this.speak("quest-target-left", state.key);
    }
    if (this.match.state === "RESCUE_OFFER") {
      const answers = new Map(this.active().map((state) => [state.key, this.firstAnswers.get(state.key)]));
      this.updateRescueOffers(this.reasons(answers, this.initialFulfilled).reasons);
    }
    this.maybeEarly();
  }

  available(id, state) {
    if (!this.rules.abilities[id]?.enabled || this.eventId === 37 || (this.blackoutOwner && this.blackoutOwner !== state.key)) return false;
    return id !== 3 || this.eventId !== 33;
  }

  cost(id) {
    const { modifiers, abilities } = this.rules;
    const adjust = this.eventId === 25 ? modifiers.inflation : this.eventId === 26 ? -modifiers.discount : 0;
    return Math.max(1, (id === 9 ? this.match.blackoutPrice : abilities[id].cost) + adjust);
  }

  abilityStatus(id, state) {
    const { match } = this;
    const { state: phase, deadline } = match;
    if (!this.available(id, state)) return "ABILITY_DISABLED";
    if (match.clock.now() >= deadline || (id === 9 ? phase !== "BRIEFING" :
      id === 3 ? phase !== "RESCUE_OFFER" || !state.offered : phase !== "DISCUSSION")) return "ABILITY_CLOSED";
    if ((id === 1 && state.shield) || (id === 2 && (state.intel || this.eventId === 14)) ||
      (id === 3 && (state.retryUntil || state.declined)) || (id === 6 && state.vault) ||
      (id === 8 && this.eventId === 11) || (id === 9 && this.blackoutOwner) || (id === 11 && this.extended)) return "ABILITY_ALREADY_USED";
    if (id === 5 && !state.quest) return "QUEST_UNAVAILABLE";
    return match.player(state.key).points < this.cost(id) ? "INSUFFICIENT_POINTS" : null;
  }

  purchase(state, data) {
    const { match, rules } = this;
    const { ability: id, target, answerId } = data;
    const error = this.abilityStatus(id, state);
    if (error) return { error };
    let result = {}, apply;
    switch (id) {
      case 1: apply = () => { state.shield = true; }; break;
      case 2: apply = () => { state.intel = firstCharacter(this.threats.ai); }; break;
      case 3: apply = () => { state.retryUntil = match.clock.now() + rules.timing.rescueAnswer; state.lock = 0; }; break;
      case 4: {
        const safe = this.category.answers.filter((a) => a !== this.threats.ai && a !== this.threats.killer && !state.safe.includes(a.id));
        if (!safe.length) return { error: "NO_SAFE_OPTION" };
        const { id: safeId } = pick(safe, match.rng);
        apply = () => state.safe.push(safeId);
        break;
      }
      case 5: {
        const player = match.player(state.key);
        const quest = assignQuest(match, this, player, state.quest.id, player.points - this.cost(id));
        if (!quest) return { error: "QUEST_UNAVAILABLE" };
        apply = () => { state.quest = quest; };
        break;
      }
      case 6: apply = () => { state.vault = true; }; break;
      case 8: {
        const other = this.states.get(target);
        if (!other || target === state.key || target === state.watch || !match.player(target).alive || !this.answers.has(answerId)) return { error: "INVALID_TARGET" };
        if (!other.answer) return { error: "NO_ANSWER_SELECTED" };
        result = { spy: other.answer === answerId };
        apply = () => { state.spy = { target, answerId, matches: result.spy }; };
        break;
      }
      case 9: apply = () => {
        this.blackoutOwner = state.key;
        match.blackoutPrice += rules.modifiers.blackoutIncrease;
        for (const participant of this.states.values()) {
          participant.quest = null;
          participant.questOutcome = "cancelled";
        }
        this.speak("blackout", null, ["BRIEFING", "DISCUSSION"]);
      }; break;
      case 11: apply = () => {
        this.extended = true;
        this.cutoff += rules.timing.overtime;
        this.discussionEnd += rules.timing.overtime;
        match.cancelVoice("ten-seconds-left", null, this.id);
        this.speak("overtime", null, ["DISCUSSION"]);
        this.scheduleDiscussion();
      }; break;
      default: return { error: "ABILITY_DISABLED" };
    }
    const purchase = this.pointTransactions.commit(JSON.stringify(["purchase", state.key, data.requestId]), ({ add }) => {
      add(state.key, -this.cost(id), abilityNames.get(id));
      return { ok: true, ...result };
    });
    if (!purchase.applied) return purchase.value;
    state.usedAbility = true;
    apply();
    if (privatePurchases[id]) this.speak(privatePurchases[id], state.key, ["DISCUSSION"]);
    if (id === 3) {
      match.cancelVoice("second-chance", state.key, this.id);
      match.scheduleWarning();
    }
    return purchase.value;
  }

  canChange(state) {
    if (!state || state.lock || !this.inputWindow) return false;
    const { match } = this;
    const now = match.clock.now();
    if (this.inputWindow === "rescue") return state.retryUntil > now;
    return now < match.deadline && (this.inputWindow !== "cursed" || state.key === this.cursed);
  }

  get inputWindow() {
    switch (this.match.state) {
      case "DISCUSSION": return "discussion";
      case "CURSED": return "cursed";
      case "SECOND_THOUGHTS": return "second-thoughts";
      case "RESCUE_OFFER": case "RESCUE": return "rescue";
      default: return null;
    }
  }

  action(player, data) {
    const { match } = this;
    if (data.kind === "categoryVote") {
      if (!player.alive || match.state !== "CATEGORY_VOTE" || match.clock.now() >= match.deadline ||
        !this.ballotOptions.some(({ id }) => id === data.categoryId)) return { error: "VOTE_CLOSED" };
      if (this.ballots.has(player.key)) return this.ballots.get(player.key) === data.categoryId ? { ok: true } : { error: "BALLOT_LOCKED" };
      this.ballots.set(player.key, data.categoryId);
      return { ok: true };
    }
    const state = this.states.get(player.key);
    if (!state || !player.alive) return { error: "NOT_ACTIVE" };
    return this.applyAction(player, state, data);
  }

  applyAction(player, state, data) {
    const { match, rules } = this;
    const discussion = match.state === "DISCUSSION" && match.clock.now() < match.deadline;
    switch (data.kind) {
      case "select":
        if (data.window !== this.inputWindow || !this.canChange(state)) return { error: "INPUT_CLOSED" };
        if (!this.answers.has(data.answerId)) return { error: "INVALID_ANSWER" };
        if (state.answer !== data.answerId) {
          state.changed ||= state.answer !== null;
          state.answer = data.answerId;
          state.selectedAt = match.clock.now();
        }
        break;
      case "lock":
        if (data.window !== this.inputWindow || !this.canChange(state) || !state.answer) return { error: "INPUT_CLOSED" };
        if (data.window === "rescue") this.lockExpiredRetries(match.clock.now());
        this.lock(state);
        this.speak("answer-lock-confirmed", state.key);
        if (match.state === "RESCUE") this.advanceRescue();
        else this.maybeEarly();
        break;
      case "ready":
        if (!discussion || !state.lock || !rules.general.earlyFinish) return { error: "VOTE_CLOSED" };
        state.ready = data.ready;
        this.maybeEarly();
        break;
      case "purchase": return this.purchase(state, data);
      case "decline":
        if (match.state !== "RESCUE_OFFER" || match.clock.now() >= match.deadline || !this.hasRescueOffer(state)) return { error: "ABILITY_CLOSED" };
        state.declined = true;
        match.cancelVoice("second-chance", state.key, this.id);
        break;
      case "freeReroll": {
        if (![ "BRIEFING", "DISCUSSION" ].includes(match.state) || match.clock.now() >= match.deadline ||
            this.eventId !== 28 || state.rerolled || !state.quest) return { error: "QUEST_UNAVAILABLE" };
        const quest = assignQuest(match, this, player, state.quest.id);
        if (!quest) return { error: "QUEST_UNAVAILABLE" };
        state.quest = quest;
        state.rerolled = true;
        break;
      }
      case "transfer": {
        const recipient = match.player(data.target);
        const other = this.states.get(data.target);
        if (!discussion || this.eventId !== 34 || !recipient?.alive || !other || data.target === player.key ||
            !Number.isSafeInteger(data.amount) || data.amount <= 0 ||
            state.outgoing + data.amount > rules.modifiers.brokerCap || data.amount > player.points ||
            !Number.isSafeInteger(recipient.points + data.amount)) return { error: "TRANSFER_UNAVAILABLE" };
        const transfer = this.pointTransactions.commit(JSON.stringify(["broker", player.key, data.requestId]), ({ add }) => {
          add(player.key, -data.amount, "Broker transfer sent");
          add(recipient.key, data.amount, "Broker transfer received");
        });
        if (transfer.applied) {
          state.outgoing += data.amount;
          this.speak("point-loss", player.key, ["DISCUSSION"]);
          this.speak("point-reward", recipient.key, ["DISCUSSION"]);
        }
        break;
      }
      default: return { error: "INVALID_REQUEST" };
    }
    return { ok: true };
  }

  view(key) {
    const { match, rules, event, category, threats } = this;
    const phase = match.state;
    const base = { id: this.id, number: this.number, phase: this.phase };
    if (phase === "EVENT_SELECTION") return { ...base, selection: this.selection };
    if (phase === "EVENT_ANNOUNCEMENT") return { ...base, announcement: this.announcement };
    if (phase === "CATEGORY_VOTE") return { ...base, event, options: this.ballotOptions.map(categoryView),
      ballot: this.ballots.get(key) ?? null, canVote: Boolean(match.player(key)?.alive) };
    if (!threats) return { ...base, event };
    const player = match.player(key);
    const state = player && !player.quit ? this.states.get(key) : null;
    const participants = this.active();
    const showRisk = this.eventId !== 16 || this.settled;
    const hints = {
      ...(threats.killer && { killerInitial: firstCharacter(threats.killer) }),
      ...(threats.leak && { safe: threats.leak.text }),
      ...(this.eventId === 14 && { aiInitial: firstCharacter(threats.ai) }),
      ...(this.blackoutOwner && { blackout: true }), ...(this.extended && { overtime: true }),
    };
    const monitored = state && player.alive && monitorPhases.has(phase) && !this.settled
      ? (this.eventId === 11 || this.cursed === key ? participants.filter((s) => s.key !== key) :
        state.watch ? participants.filter((s) => s.key === state.watch) : []) : [];
    return {
      ...base, category: categoryView(category), event, hints,
      choices: category.answers.map(({ id, text }) => ({ id, text, risk: !showRisk ? null :
        threats.high.includes(id) ? rules.ai.highPercent : threats.zero.includes(id) ? 0 : threats.lowPercent,
      high: showRisk && threats.high.includes(id) })),
      discussionEndsAt: this.discussionEnd, inputEndsAt: this.cutoff,
      readyCount: participants.filter(({ ready }) => ready).length,
      earlyFinish: rules.general.earlyFinish && this.eventId !== 17,
      ...(this.eventId === 30 && !this.settled && !match.result && { openQuests: participants.filter((s) => s.quest).map((s) =>
        ({ key: s.key, quest: questView(s.quest, rules) })) }),
      ...(this.settled && { results: this.results, ai: [threats.ai.text], killer: threats.killer?.text,
        bankruptcyCount: phase === "REVEAL" ? this.bankruptcyCount : 0,
        eliminationAudio: phase === "REVEAL" ? this.eliminationAudio : null }),
      ...(state && { own: {
        answerId: state.answer, locked: Boolean(state.lock), ready: state.ready, canInput: player.alive && this.canChange(state),
        window: this.inputWindow,
        canReady: rules.general.earlyFinish && phase === "DISCUSSION" && Boolean(state.lock),
        quest: questView(state.quest, rules), questOutcome: state.questOutcome ?? null,
        ledger: state.ledger.map((entry) => ({ ...entry })), notices: [...state.notices], shield: state.shield, intel: state.intel,
        vault: Boolean(state.vault), safe: [...state.safe], spy: state.spy ? { ...state.spy } : null,
        monitored: monitored.map((s) => ({ key: s.key, answer: this.answers.get(s.answer)?.text ?? null })),
        canReroll: this.eventId === 28 && ["BRIEFING", "DISCUSSION"].includes(phase) && !!state.quest && !state.rerolled,
        brokerRemaining: this.eventId === 34 && phase === "DISCUSSION" ? rules.modifiers.brokerCap - state.outgoing : null,
        rescueOffered: phase === "RESCUE_OFFER" && this.hasRescueOffer(state),
        retryUntil: !this.settled && !state.lock ? state.retryUntil : null,
        abilities: player.alive && !this.settled ? abilities.map(({ id, title }) =>
          ({ id, title, cost: this.cost(id), reason: this.abilityStatus(id, state) })) : [],
      } }),
    };
  }
}
