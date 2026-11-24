import { categoryView, normalize, planCategory } from "./categories.js";
import { DANGEROUS_ALLIANCE, SECOND_THOUGHTS, jackpot, selectEvent, setupInput, smallerCategoryNotice, voteWinner } from "./events.js";
import { newSeed, pick, sample, seeded } from "./random.js";
import { announcementTimeline, competitorStatus, eliminationTimeline, selectionTimeline } from "./presentation.js";
import { EPIC_ANSWER_MS, EPIC_CHANCE, planEpicRound, resolveEpicRound } from "./epic.js";
import { SECOND_THOUGHTS_MS } from "./settings.js";

const byKey = (list, key) => list.find((item) => item.key === key);
const specialState = { 12: "PREDICT", 20: "CATEGORY_VOTE" };
const inputStates = ["INPUT", "CURSED", "SECOND_THOUGHTS"];
const draftVisibleStates = [...inputStates, "LOCKED"];
const abstentionsAllowed = ["PREDICT", "CATEGORY_VOTE", "FATE_VOTE"];

export function checkedAnswer(round, key, value) {
  const answer = value ? round.category.index.get(normalize(value)) : null;
  if (!answer) return { reason: value?.trim() ? "INVALID_ANSWER" : "EMPTY_ANSWER" };
  if (round.assists.has(key) && !round.assists.get(key).answers.includes(answer)) {
    return { reason: "ANSWER_ASSIST_NOT_PERMITTED", attempted: answer };
  }
  return { answer };
}

function acceptedAnswers(round, inactive) {
  return round.entrants.map((key) => ({
    key,
    ...(inactive(key) ? { reason: "FORFEIT" } : checkedAnswer(round, key, round.drafts.get(key)?.text)),
  }));
}

function hasCollision(round, inactive) {
  const seen = new Set(round.ai);
  for (const { answer } of acceptedAnswers(round, inactive)) {
    if (!answer) continue;
    if (seen.has(answer)) return true;
    seen.add(answer);
  }
  return false;
}

export function resolveAnswers(round, rng, inactive = () => false) {
  const rows = acceptedAnswers(round, inactive);
  const valid = rows.filter(({ answer }) => answer);
  if (round.event?.id === 15) {
    const copied = pick(valid, rng);
    round.ai = copied ? [copied.answer] : [];
    round.params.copySource = copied?.key ?? null;
    if (!copied) round.params.error = "NO_VALID_COPY_TARGET";
  }
  const counts = new Map();
  for (const { answer } of valid) counts.set(answer, (counts.get(answer) ?? 0) + 1);
  for (const row of valid) {
    row.humanMatches = counts.get(row.answer) - 1;
    row.aiMatch = round.ai.includes(row.answer);
    const challenged = round.event?.id === DANGEROUS_ALLIANCE && row.key === round.params.role;
    if (row.answer === round.params.trap) row.reason = "KILLER_WORD";
    else if (challenged && row.aiMatch) row.reason = "ALLIANCE_AI_COLLISION";
    else if (challenged && row.humanMatches) { row.allianceEarned = true; row.saved = true; }
    else if (row.humanMatches) row.reason = "ANSWER_COLLISION";
    else if (row.aiMatch) {
      if (round.immuneKeys?.has(row.key)) { row.aiImmunityUsed = true; row.saved = true; }
      else row.reason = "ANSWER_COLLISION";
    }
    if (row.reason && ((round.event?.id === 2 && row.key === round.params.role) ||
      round.params.jackpots?.includes(row.key))) {
      row.reason = null;
      row.saved = true;
    }
  }
  if (round.event?.id === 21 && valid.length && rows.every((row) => row.reason)) {
    const winner = pick(valid, rng);
    winner.reason = null;
    winner.saved = true;
    round.params.lottery = winner.key;
  }
  return rows;
}

export class Match {
  constructor({ id, mode, capacity, players, catalog, settings, clock, audit, notify, seed = newSeed(), forcedEvent }) {
    this.id = id;
    this.mode = mode;
    this.capacity = capacity;
    this.players = players.map(({ id: account, key, name, type, connected }) => ({
      account, key, name, type, connected, alive: true, quit: false, aiImmunityRound: null,
    }));
    this.catalog = catalog;
    this.settings = Object.freeze({ ...settings, answerMs: Object.freeze({ ...settings.answerMs }),
      enabledEventIds: settings.enabledEventIds && Object.freeze([...settings.enabledEventIds]) });
    this.clock = clock;
    this.audit = audit;
    this.notify = notify;
    this.seed = seed;
    this.rng = seeded(seed);
    this.epicRoll = settings.epicEvents ? seeded(seed + ":epic")() : null;
    this.epicActive = this.epicRoll !== null && this.epicRoll < EPIC_CHANCE;
    this.roundLimit = this.epicActive ? this.players.length : null;
    this.forcedEvent = forcedEvent ?? settings.forcedEventId ?? null;
    this.forcedEventRound = null;
    this.started = clock.now();
    this.used = new Set();
    this.previous = null;
    this.round = null;
    this.number = 0;
    this.earlyBrutal = false;
    this.revision = 0;
    this.brutalBonus = false;
    this.result = null;
  }

  start() {
    this.audit("match:start", {
      id: this.id, mode: this.mode, capacity: this.capacity, started: this.started, players: this.players.length,
      epicRoll: this.epicRoll, epicActive: this.epicActive, roundLimit: this.roundLimit,
      seed: this.seed, catalog: this.catalog.version, gameVersion: "0.7.0",
      configuration: { version: this.settings.configVersion ?? null, answerMode: this.settings.answerMode ?? "TYPE",
        ordinaryEvents: this.settings.ordinaryEvents, epicEvents: this.settings.epicEvents,
        enabledEventIds: this.settings.enabledEventIds ?? null, forcedEventId: this.forcedEvent },
    });
    if (this.epicActive) this.transition("EPIC_INTRO", this.settings.epicIntroMs, () => this.nextRound());
    else this.nextRound();
  }

  transition(state, ms, callback) {
    this.transitionAt(state, ms == null ? null : this.clock.now() + ms, callback);
  }

  transitionAt(state, deadline, callback) {
    this.clock.clear(this.timer);
    const revision = ++this.revision;
    this.state = state;
    this.deadline = deadline;
    if (callback) {
      const run = () => {
        if (revision !== this.revision) return;
        const remaining = this.deadline - this.clock.now();
        if (remaining > 0) {
          this.timer = this.clock.set(run, Math.ceil(remaining));
          return;
        }
        try { callback(); } catch (error) {
          console.error("Match transition failed", this.id, error.name);
          this.void("INTERNAL_ERROR");
        }
      };
      this.timer = this.clock.set(run, Math.max(0, deadline - this.clock.now()));
    }
    this.notify();
  }

  nextRound() {
    const roster = this.players.filter((player) => player.alive && !player.quit);
    if (roster.length <= 1) {
      if (roster.length) this.finish("WIN", [roster[0].key]);
      else this.void("ALL_PLAYERS_LEFT");
      return;
    }
    this.number++;
    const epic = this.epicActive ? planEpicRound(this.catalog, this.used, this.round?.category.id, this.rng) : null;
    if (this.epicActive && !epic) return this.void("CONTENT_UNAVAILABLE");
    const base = epic ? { phase: "epic", interval: epic.bounds, category: epic.category, earlyBrutal: false }
      : planCategory(this, roster.length, this.settings, this.rng);
    if (base.error) return this.void(base.error);
    const forced = !epic && this.settings.ordinaryEvents && this.forcedEventRound === null &&
      (this.settings.enabledEventIds?.includes(this.forcedEvent) ?? true) ? this.forcedEvent : null;
    const plan = !epic && this.settings.ordinaryEvents
      ? selectEvent(this, base, roster, this.settings, this.rng, forced)
      : { base, category: base.category };
    const activated = forced != null && plan.event?.id === forced;
    if (activated) this.forcedEventRound = this.number;
    if (plan.role && plan.event.id === 1) roster.push(byKey(this.players, plan.role));
    this.earlyBrutal = plan.base.earlyBrutal;
    if (plan.event?.id === 4 && plan.base.phase === "brutal") this.brutalBonus = true;

    const round = this.round = {
      number: this.number, id: this.id + "." + this.number, phase: plan.base.phase,
      interval: plan.base.interval, category: plan.category, event: plan.event,
      entrants: roster.map(({ key }) => key), drafts: new Map(), assists: new Map(), ballots: new Map(),
      immuneKeys: new Set(roster.filter(({ aiImmunityRound }) => aiImmunityRound === this.number).map(({ key }) => key)),
      candidates: plan.candidates ?? [], ineligible: plan.reasons ?? {},
      params: { role: plan.role ?? null, baseCount: plan.baseCount ?? null, options: plan.pairs ?? [] },
      auditTimes: {}, ai: [], rows: null,
    };
    round.inputMode = epic ? null : plan.event?.id === 16 ? "TYPE" : this.settings.answerMode ?? "TYPE";
    round.forced = forced ? { id: forced, activated, reason: plan.reasons[forced] ?? null } : null;
    if (epic) {
      round.epicChoices = epic.choices;
      this.openInput();
      return;
    }
    if (!round.event) {
      if (plan.candidates) round.params.error = "EVENT_POOL_UNAVAILABLE";
      return this.afterIntro();
    }
    const visualRandom = seeded(this.seed + ":selection:" + round.number);
    round.selection = selectionTimeline(this.clock.now(), round.candidates, plan.event.id,
      Math.floor(visualRandom() * 2 ** 32), this.settings);
    this.transitionAt("EVENT_SELECTION", round.selection.endsAt, () => {
      if (round.event.id === 1) {
        const revived = byKey(this.players, round.params.role);
        if (!revived.quit) revived.alive = true;
      }
      round.announcement = announcementTimeline(round.selection.endsAt, round.event, this.settings);
      this.transitionAt("EVENT_ANNOUNCEMENT", round.announcement.endsAt, () => this.afterIntro());
    });
  }

  afterIntro() {
    const round = this.round;
    const state = specialState[round.event?.id];
    if (state) {
      this.transition(state, this.settings.specialMs, () => {
        if (state === "PREDICT") {
          round.params.predictions = Object.fromEntries(round.ballots);
          round.params.jackpots = jackpot(round.ballots, round.category.count);
        } else {
          const options = round.params.options;
          const { counts, winner, tied } = voteWinner(options.map(({ id }) => id), round.ballots, this.rng);
          const unequal = options[0].count !== options[1].count;
          round.category = tied && unequal
            ? options.reduce((a, b) => a.count < b.count ? a : b)
            : options.find(({ id }) => id === winner);
          round.params.categoryVotes = Object.fromEntries(round.ballots);
          round.params.categoryTotals = counts;
          round.params.notice = tied ? (unequal ? smallerCategoryNotice : "The vote tied. The category was chosen at random.") : null;
        }
        round.ballots.clear();
        this.openInput();
      });
      round.auditTimes[state] = this.deadline;
      return;
    }
    this.openInput();
  }

  openInput() {
    const round = this.round;
    const id = round.event?.id;
    const duration = this.epicActive ? EPIC_ANSWER_MS : this.settings.answerMs[round.phase] +
      (id === 7 ? 5000 : id === 8 ? -5000 : 0);
    if (!this.epicActive && (this.used.has(round.category.id) || (this.previous != null && round.category.count >= this.previous && !round.event?.shrinkOverride) ||
      (round.category.count > round.interval.max && !round.event?.capOverride))) {
      this.void("RULE_CONFLICT");
      return;
    }
    if (!this.epicActive) setupInput(round, this.rng);
    round.started = this.clock.now();
    round.lockAt = round.started + duration - (id === 17 ? 2000 : 0);
    round.revealAt = round.started + duration + (id === 6 ? 6700 : 0);
    round.aiAt = round.ai.length ? round.started : null;
    if (id === SECOND_THOUGHTS) {
      Object.freeze(round.ai);
      round.secondThoughts = { initialDeadline: round.lockAt, aiLocked: Object.isFrozen(round.ai), extension: null };
    }
    round.connectedAtLock = {};
    this.used.add(round.category.id);
    this.previous = round.category.count;
    this.transitionAt("INPUT", round.lockAt, () => {
      for (const { key, connected } of this.players) {
        if (id !== 6 || key !== round.params.role) round.connectedAtLock[key] = connected;
      }
      if (id === 6) this.transitionAt("CURSED", round.revealAt, () => this.resolve());
      else if (id === 17) this.transitionAt("LOCKED", round.revealAt, () => this.resolve());
      else this.resolve();
    });
  }

  inputDeadline(key) {
    const { event, params, revealAt, lockAt, secondThoughts } = this.round;
    if (this.state === "SECOND_THOUGHTS") return secondThoughts.extension.endsAt;
    return event?.id === 6 && params.role === key ? revealAt : lockAt;
  }

  canInput(key) {
    return inputStates.includes(this.state) && this.round.entrants.includes(key) &&
      byKey(this.players, key).alive && this.clock.now() < this.inputDeadline(key);
  }

  get inputPhase() {
    if (this.round?.event?.id !== SECOND_THOUGHTS || !inputStates.includes(this.state)) return undefined;
    return this.state === "SECOND_THOUGHTS" ? "reconsideration" : "initial";
  }

  draft(key, { roundId, seq, text, inputPhase }) {
    if (roundId !== this.round?.id || !this.canInput(key)) return { error: "INPUT_CLOSED" };
    if (inputPhase !== this.inputPhase) return { error: "STALE_INPUT_PHASE" };
    const round = this.round;
    const current = round.drafts.get(key);
    if (current && seq <= current.seq) return { error: "STALE_DRAFT" };
    if (this.epicActive && !Object.hasOwn(round.epicChoices, text)) return { error: "INVALID_EPIC_CHOICE" };
    const validation = this.epicActive ? { answer: round.epicChoices[text] } : checkedAnswer(round, key, text);
    if (round.inputMode === "SELECT" && validation.answer?.text !== text) return { error: "INVALID_SELECTION" };
    round.drafts.set(key, {
      text, seq, ts: this.clock.now(), edits: (current?.edits ?? 0) + 1,
      firstValid: current?.firstValid ?? (validation.answer ? this.clock.now() - round.started : null),
    });
    if ([6, 11, 19].includes(round.event?.id)) this.notify();
    return { seq, validation: round.event?.id === 16 ? null : validation.reason ?? "VALID" };
  }

  assist(key, roundId, inputPhase) {
    if (roundId !== this.round?.id || !this.canInput(key)) return { error: "INPUT_CLOSED" };
    if (inputPhase !== this.inputPhase) return { error: "STALE_INPUT_PHASE" };
    const round = this.round;
    if (this.epicActive || round.inputMode === "SELECT" || round.event?.id === 16) return { error: "ASSIST_DISABLED" };
    if (!round.assists.has(key)) {
      const answers = sample(round.category.answers, Math.ceil(round.category.count / 2), this.rng);
      const previous = round.drafts.get(key);
      const current = previous?.text.trim() && round.category.index.get(normalize(previous.text));
      round.assists.set(key, {
        answers,
        clearSeq: previous?.text.trim() && !answers.includes(current) ? previous.seq : null,
        at: this.clock.now(),
      });
    }
    this.notify();
    return { ok: true };
  }

  ballot(key, { roundId, value, stage }) {
    if (roundId !== this.round?.id || stage !== this.state || !abstentionsAllowed.includes(stage) ||
        this.clock.now() >= this.deadline || byKey(this.players, key)?.quit) return { error: "VOTE_CLOSED" };
    const round = this.round;
    const eligible = stage === "FATE_VOTE" ? round.voters.includes(key) : round.entrants.includes(key);
    const valid = stage === "PREDICT" ? Number.isInteger(value) && value >= 1 && value <= 80
      : stage === "CATEGORY_VOTE" ? round.params.options.some(({ id }) => id === value)
        : round.targets.includes(value) && !byKey(this.players, value).quit;
    if (!eligible || !valid) return { error: "INVALID_BALLOT" };
    if (round.ballots.has(key)) return { error: "BALLOT_LOCKED" };
    round.ballots.set(key, value);
    this.notify();
    return { ok: true };
  }

  resolve() {
    const round = this.round;
    if (round.rows || !draftVisibleStates.includes(this.state)) return;
    if (this.epicActive) {
      const { rows, ...vote } = resolveEpicRound(round, seeded(this.seed + ":coin:" + round.number),
        (key) => byKey(this.players, key).quit);
      round.rows = rows;
      round.epicVote = vote;
      if (vote.tied) {
        const flipAt = this.clock.now() + this.settings.epicTieHoldMs;
        round.coin = { flipAt, landsAt: flipAt + this.settings.epicFlipMs };
        this.transitionAt("EPIC_TIE", round.coin.landsAt, () => this.commitRound());
      } else this.commitRound();
      return;
    }
    const inactive = (key) => !byKey(this.players, key).alive;
    if (round.secondThoughts) {
      const now = this.clock.now();
      if (now < this.deadline) return;
      if (this.state === "INPUT" && !round.secondThoughts.extension && hasCollision(round, inactive)) {
        const endsAt = now + SECOND_THOUGHTS_MS;
        round.secondThoughts.extension = { startedAt: now, endsAt };
        round.revealAt = endsAt;
        round.connectedAtLock = {};
        round.auditTimes.SECOND_THOUGHTS = endsAt;
        this.transitionAt("SECOND_THOUGHTS", endsAt, () => this.resolve());
        return;
      }
    }
    round.rows = resolveAnswers(round, this.rng, inactive);
    if (round.event?.id === 15 && round.ai.length) round.aiAt = this.clock.now();
    for (const { key, connected } of this.players) round.connectedAtLock[key] ??= connected;
    if (round.event?.id === 18) {
      round.voters = round.rows.filter(({ reason }) => reason && reason !== "FORFEIT").map(({ key }) => key);
      round.targets = round.rows.filter(({ reason }) => !reason).map(({ key }) => key);
      if (round.voters.length && round.targets.length) {
        this.transition("FATE_VOTE", this.settings.specialMs, () => {
          const targets = round.targets.filter((key) => !byKey(this.players, key).quit);
          const ballots = new Map([...round.ballots].filter(([key]) => byKey(this.players, key).connected));
          round.params.fateVotes = Object.fromEntries(round.ballots);
          if (targets.length && round.voters.some((key) => !byKey(this.players, key).quit)) {
            const { winner, counts } = voteWinner(targets, ballots, this.rng);
            round.params.fateTarget = winner;
            round.params.fateTotals = counts;
            byKey(round.rows, winner).reason = "TWISTED_FATE";
          }
          this.commitRound();
        });
        round.auditTimes.FATE_VOTE = this.deadline;
        return;
      }
    }
    this.commitRound();
  }

  commitRound() {
    const round = this.round;
    if (this.state === "REVEAL" || this.state === "FINISHED") return;
    for (const row of round.rows) {
      const player = byKey(this.players, row.key);
      if (player.quit) row.reason = "FORFEIT";
      player.alive = !row.reason;
      if (player.aiImmunityRound === round.number) player.aiImmunityRound = null;
      if (row.allianceEarned && player.alive) player.aiImmunityRound = round.number + 1;
    }
    if (round.event?.id === DANGEROUS_ALLIANCE) {
      const challenged = byKey(round.rows, round.params.role);
      round.allianceResult = { key: challenged.key,
        outcome: challenged.reason ?? (challenged.allianceEarned ? "ALLIANCE_SUCCESS" : "UNIQUE_ANSWER"),
        grantedForRound: !challenged.reason && challenged.allianceEarned ? round.number + 1 : null };
    }
    const winners = round.rows.filter(({ reason }) => !reason).map(({ key }) => key);
    const draw = round.rows.filter(({ reason }) => reason !== "FORFEIT").map(({ key }) => key);
    const outcome = this.epicActive ? this.epicOutcome(winners) : winners.length === 1 ? { kind: "WIN", keys: winners } :
      winners.length === 0 ? draw.length ? { kind: "DRAW", keys: draw } : { kind: "VOID", keys: [], reason: "ALL_PLAYERS_LEFT" } : null;
    this.audit("round", this.roundRecord(outcome));
    const now = this.clock.now();
    const eliminated = round.rows.filter(({ reason }) => reason && reason !== "FORFEIT").length;
    round.eliminationAudio = eliminationTimeline(now, eliminated, this.settings.voices,
      seeded(this.seed + ":elimination-voice:" + round.number));
    this.transitionAt("REVEAL", round.eliminationAudio?.endsAt ?? now + this.settings.revealMs, () => {
      const final = this.epicActive ? this.epicOutcome(winners.filter((key) => !byKey(this.players, key).quit)) : outcome;
      if (final) this.finish(final.kind, final.keys, final.reason);
      else this.nextRound();
    });
  }

  epicOutcome(winners) {
    if (!winners.length) return { kind: "DRAW", keys: [], reason: "EPIC_NO_SURVIVORS" };
    if (winners.length === 1) return { kind: "WIN", keys: winners };
    return this.number === this.roundLimit ? { kind: "DRAW", keys: winners } : null;
  }

  roundRecord(outcome) {
    const round = this.round;
    const { role, baseCount, options, exclusions = [], trap, spy, leak, initial, ...effects } = round.params;
    return {
      matchId: this.id, number: round.number, phase: round.phase, earlyBrutal: this.earlyBrutal,
      category: round.category.id, version: round.category.version, count: round.category.count,
      bounds: round.interval, started: round.started, lockAt: round.lockAt, revealAt: round.revealAt,
      inputMode: round.inputMode, forcedEvent: round.forced,
      ...(round.secondThoughts && { secondThoughts: { initialDeadline: round.secondThoughts.initialDeadline,
        activated: Boolean(round.secondThoughts.extension), extendedDeadline: round.secondThoughts.extension?.endsAt ?? null,
        aiLocked: round.secondThoughts.aiLocked } }),
      ...(round.allianceResult && { alliance: { ...round.allianceResult,
        matchedAI: Boolean(byKey(round.rows, round.params.role).aiMatch),
        humanQualified: Boolean(byKey(round.rows, round.params.role).allianceEarned) } }),
      ...(this.epicActive && { epic: { ...round.epicVote, coin: round.coin ?? null,
        choices: Object.fromEntries(Object.entries(round.epicChoices).map(([side, { id }]) => [side, id])) } }),
      ai: { mode: round.event?.id === 15 ? "copied" : round.ai.length ? "random" : "absent",
        at: round.aiAt, answers: round.ai.map(({ id }) => id), excluded: exclusions.map(({ id }) => id),
        matches: round.ai.map((answer) => round.rows.filter((row) => row.answer === answer).length) },
      event: { id: round.event?.id ?? null, version: round.event?.version ?? null,
        candidates: round.candidates, ineligible: round.ineligible, role, baseCount, deadlines: round.auditTimes,
        selection: round.selection ?? null, announcementEndedAt: round.announcement?.endsAt ?? null,
        capOverride: round.event?.capOverride ?? false, shrinkOverride: round.event?.shrinkOverride ?? false,
        options: options.map(({ id, count }) => ({ id, count })), trap: trap?.id ?? null, spy: spy ?? null,
        leaked: leak?.id ?? null, initial: initial ?? null, ...effects },
      answers: round.rows.map((row) => {
        const assist = round.assists.get(row.key);
        const draft = round.drafts.get(row.key);
        return {
          player: row.key, type: byKey(this.players, row.key).type, answer: row.answer?.id ?? row.attempted?.id ?? null,
          valid: Boolean(row.answer), alias: Boolean(!this.epicActive && row.answer && normalize(draft.text) !== normalize(row.answer.text)),
          edits: draft?.edits ?? 0, firstValidMs: draft?.firstValid ?? null,
          lastAt: draft?.ts ?? null, connected: round.connectedAtLock[row.key],
          assist: assist ? { at: assist.at, size: assist.answers.length, ids: assist.answers.map(({ id }) => id),
            permitted: Boolean(row.answer) } : null,
          humanMatches: row.humanMatches ?? 0, aiMatch: row.aiMatch ?? false,
          ...(round.immuneKeys.has(row.key) && { aiImmunity: { validForRound: round.number,
            expiredAtRound: round.number, preventedElimination: Boolean(row.aiImmunityUsed) } }),
          reason: row.reason ?? null, survived: !row.reason, saved: Boolean(row.saved),
        };
      }),
      outcome,
    };
  }

  forfeit(key) {
    const player = byKey(this.players, key);
    if (player && !this.result) {
      player.quit = true;
      player.alive = false;
      player.connected = false;
      player.aiImmunityRound = null;
      if (this.players.every((other) => other.quit) && this.state !== "REVEAL") return this.void("ALL_PLAYERS_LEFT");
      if (this.epicActive && ["EPIC_INTRO", "INPUT"].includes(this.state)) {
        const remaining = this.players.filter(({ alive }) => alive);
        if (remaining.length === 1) return this.finish("WIN", [remaining[0].key]);
      }
      this.notify();
    }
  }

  void(reason) { this.finish("VOID", [], reason); }

  finish(kind, keys, reason = null) {
    if (this.result) return;
    this.result = { kind, keys, reason };
    for (const player of this.players) player.aiImmunityRound = null;
    this.audit("match:end", { id: this.id, ended: this.clock.now(), result: this.result,
      forcedEvent: this.forcedEvent ? { id: this.forcedEvent, activatedRound: this.forcedEventRound } : null,
      stats: kind === "VOID" ? [] : this.players.filter(({ type }) => type !== "guest").map(({ account, key, quit }) =>
        ({ account, result: keys.includes(key) ? kind : quit ? "FORFEIT" : "LOSS" })) });
    this.transition("FINISHED");
  }

  view(key) {
    const { round, state, result } = this;
    const player = byKey(this.players, key);
    const fateVoting = state === "FATE_VOTE";
    const fateTargets = fateVoting ? round.targets.filter((key) => !byKey(this.players, key).quit) : [];
    const roster = this.players.map(({ key, name, connected, alive, quit, aiImmunityRound }) => {
      const surviving = alive && (!fateVoting || fateTargets.includes(key));
      return { key, name, connected, alive: surviving, quit,
        ...(surviving && aiImmunityRound === this.number && { aiImmunity: true }) };
    });
    const view = { id: this.id, state, deadline: this.deadline, roster, result,
      variant: this.epicActive ? "epic" : "standard", roundLimit: this.roundLimit };
    if (!round) return view;
    const visible = draftVisibleStates.includes(state) || ["EPIC_TIE", "FATE_VOTE", "REVEAL", "FINISHED"].includes(state);
    const eventId = round.event?.id;
    const own = round.drafts.get(key);
    const assist = round.assists.get(key);
    const cleared = own && assist?.clearSeq === own.seq;
    const validation = visible && own && eventId !== 16
      ? this.epicActive ? "VALID" : cleared ? "ANSWER_ASSIST_NOT_PERMITTED" : checkedAnswer(round, key, own.text).reason ?? "VALID"
      : null;
    const canViewDrafts = player?.alive && draftVisibleStates.includes(state);
    const targets = canViewDrafts
      ? eventId === 11 || (eventId === 6 && round.params.role === key)
        ? round.entrants.filter((other) => other !== key)
        : eventId === 19 ? [round.params.spy[key]].filter(Boolean) : [] : [];
    const showResults = (state === "REVEAL" || state === "FINISHED") && round.rows && round.connectedAtLock;
    const preparing = state === "EVENT_SELECTION";
    const event = !preparing && round.event ? { id: eventId, title: round.event.title,
      description: eventId === 20 && round.params.options[0]?.count !== round.params.options[1]?.count
        ? "Vote for the category you want to play. Each option shows its valid-answer count."
        : round.event.description,
      role: eventId === DANGEROUS_ALLIANCE ? null : round.params.role, notice: visible ? round.params.notice : null,
      hints: visible ? { leak: round.params.leak?.text, initial: round.params.initial,
        exclusions: round.params.exclusions?.map(({ text }) => text), jackpots: round.params.jackpots } : null,
    } : null;
    return {
      ...view, round: { id: round.id, number: round.number, phase: round.phase, event,
        inputMode: preparing ? null : round.inputMode,
        inputPhase: this.inputPhase,
        ...(state === "SECOND_THOUGHTS" && { reconsideration: round.secondThoughts.extension }),
        ...(!preparing && !showResults && eventId === DANGEROUS_ALLIANCE && player?.alive &&
          key === round.params.role && { allianceChallenge: true }),
        ...(showResults && round.allianceResult && { allianceResult: round.allianceResult }),
        ...(round.inputMode === "SELECT" && draftVisibleStates.includes(state) && { choices: round.category.answers.map(({ text }) => text) }),
        selection: preparing ? round.selection : null,
        announcement: state === "EVENT_ANNOUNCEMENT" ? round.announcement : null,
        eliminationAudio: state === "REVEAL" ? round.eliminationAudio : null,
        ...(this.epicActive && { epic: {
          choices: Object.entries(round.epicChoices).map(([side, { text }]) => ({ side, text })),
          totals: state === "EPIC_TIE" || showResults ? round.epicVote.totals : null,
          winner: showResults ? round.epicVote.winner : null,
          coin: round.coin ?? null,
        } }),
        competitors: this.epicActive ? [] : competitorStatus(round, { preparing, accepting: visible, revealed: Boolean(showResults) }),
        category: visible && round.started != null ? categoryView(round.category) : null,
        canInput: this.canInput(key), lockAt: visible && round.started != null ? this.inputDeadline(key) : null,
        revealAt: round.revealAt, started: round.started, assistEnabled: !this.epicActive && round.inputMode === "TYPE" && eventId !== 16,
        assist: assist?.answers.map(({ text }) => text) ?? null,
        own: { seq: own?.seq ?? 0, text: cleared ? "" : own?.text ?? "", validation },
        drafts: targets.map((other) => ({ key: other, text: round.drafts.get(other)?.text ?? "" })),
        options: state === "CATEGORY_VOTE" ? round.params.options.map(categoryView) : [],
        canVote: !player?.quit && (fateVoting ? fateTargets.length > 0 && round.voters.includes(key) : round.entrants.includes(key)),
        targets: fateTargets,
        ballot: round.ballots.get(key) ?? null, votesCast: round.ballots.size,
        results: showResults ? round.rows.map(({ key, answer, attempted, reason, saved, aiMatch, humanMatches, aiImmunityUsed, allianceEarned }) =>
          ({ key, answer: (answer ?? attempted)?.text ?? null, reason, saved, aiMatch, humanMatches, aiImmunityUsed, allianceEarned })) : null,
        ai: showResults ? round.ai.map(({ text }) => text) : null,
        trap: showResults ? round.params.trap?.text : null,
        lottery: showResults ? round.params.lottery : null,
        fateTarget: showResults ? round.params.fateTarget : null,
      },
    };
  }
}
