import { defaultRules, snapshotRules } from "../../shared/v2-rules.js";
import { categoryView } from "./categories.js";
import { planEpicRound, resolveEpicRound } from "./epic.js";
import { mathQuestion } from "./math-finale.js";
import { eliminationTimeline } from "./presentation.js";
import { voiceRegistry } from "./voice-registry.js";
import { newSeed, seeded } from "./random.js";
import { StandardRound } from "./standard-round.js";
import { planStandardRound } from "./v2-events.js";

const discussionChat = new Set(["DISCUSSION", "CHAT_ONLY", "CURSED", "SECOND_THOUGHTS", "RESCUE_OFFER", "RESCUE", "REVEAL", "FINISHED"]);
const warningPhases = new Set(["DISCUSSION", "CURSED", "SECOND_THOUGHTS", "RESCUE_OFFER", "RESCUE", "INPUT", "FINAL_QUESTION"]);

export class Match {
  constructor({ id, mode, capacity, players, catalog, settings, clock, audit, notify, seed = newSeed(), forcedEvent }) {
    Object.assign(this, { id, mode, capacity, catalog, clock, audit, notify, seed });
    this.rules = snapshotRules(settings.rules ?? defaultRules);
    this.settings = Object.freeze({ ...settings, rules: this.rules,
      enabledEventIds: settings.enabledEventIds && Object.freeze([...settings.enabledEventIds]) });
    this.players = players.map(({ id: account, key, name, type, connected }, i) => ({
      account, key, name, type, connected, number: i + 1, alive: true, quit: false,
      points: this.rules.general.startingPoints, pointRewardRevision: 0, lastRound: 0, lastQuest: null, lastMatches: [],
    }));
    this.rng = seeded(seed);
    this.epicRoll = settings.epicEvents ? seeded(seed + ":epic")() : null;
    this.epicActive = this.epicRoll !== null && this.epicRoll * 100 < this.rules.general.epicPercent;
    this.roundLimit = this.epicActive ? players.length : this.rules.general.maxRounds;
    this.forcedEvent = forcedEvent ?? settings.forcedEventId ?? null;
    this.forcedEventRound = null;
    this.blackoutPrice = this.rules.abilities[9].cost;
    this.used = new Set();
    this.round = null;
    this.number = 0;
    this.revision = 0;
    this.result = null;
    this.actionReceipts = new Map();
    this.lastAction = new Map();
    this.voiceCues = [];
    this.voiceSeq = 0;
    this.warned = new Map();
  }

  player(key) { return this.players.find((player) => player.key === key); }
  living() { return this.players.filter(({ alive, quit }) => alive && !quit); }
  get chatEnabled() { return !this.epicActive && !this.finale && discussionChat.has(this.state); }

  start() {
    this.audit("match:start", { id: this.id, mode: this.mode, capacity: this.capacity, started: this.clock.now(),
      players: this.players.length, epicActive: this.epicActive, roundLimit: this.roundLimit, gameVersion: "2.0",
      catalog: this.catalog.version, configuration: { version: this.settings.configVersion ?? null } });
    if (this.epicActive && this.players.length > 2) {
      this.speak("epic-mode", null, { phases: ["EPIC_INTRO", "INPUT"], startBy: this.clock.now() + this.settings.epicIntroMs });
      this.transition("EPIC_INTRO", this.settings.epicIntroMs, () => this.nextRound());
    } else this.nextRound();
  }

  transition(state, ms, callback) {
    this.transitionAt(state, ms == null ? null : this.clock.now() + ms, callback);
  }

  transitionAt(state, deadline, callback) {
    this.clock.clear(this.timer);
    this.deadlineTask = null;
    const revision = ++this.revision;
    this.state = state;
    this.deadline = deadline;
    if (callback) {
      const run = () => {
        if (revision !== this.revision || this.deadlineTask !== run) return;
        const remaining = this.deadline - this.clock.now();
        if (remaining > 0) {
          this.timer = this.clock.set(run, Math.ceil(remaining));
          return;
        }
        this.deadlineTask = null;
        this.clock.clear(this.timer);
        try { callback(); } catch (error) {
          console.error("Match transition failed", this.id, error.name);
          this.void("INTERNAL_ERROR");
        }
      };
      this.deadlineTask = run;
      this.timer = this.clock.set(run, Math.max(0, deadline - this.clock.now()));
    }
    this.scheduleWarning();
    if (!this.committing) this.notify();
  }

  speak(name, to = null, { phases, at = this.clock.now(), startBy, timeline, roundId, questionId } = {}) {
    const definition = voiceRegistry.get(name);
    const asset = this.settings.voices?.get(name);
    if (!asset || definition?.audience !== (to == null ? "public" : "private")) return null;
    const now = this.clock.now();
    this.voiceCues = this.voiceCues.filter(({ discardAt }) => discardAt > now).slice(-119);
    const latest = startBy ?? at + (definition.priority >= 70 ? 8500 : 4000);
    const cue = { id: ++this.voiceSeq, name, ...asset, at, startBy: latest, priority: definition.priority,
      ...(timeline && { timeline }), discardAt: timeline?.endsAt ?? latest + asset.durationMs + 1000 };
    this.voiceCues.push({ to, phases, roundId, questionId, discardAt: cue.discardAt, cue });
    return cue;
  }

  voiceView(key) {
    if (!this.player(key) || this.player(key).quit) return [];
    const now = this.clock.now();
    return this.voiceCues.filter(({ to, phases, roundId, questionId, discardAt }) => (to == null || to === key) &&
      discardAt > now && (!phases || phases.includes(this.state)) && (!roundId || roundId === this.round?.id) &&
      (!questionId || questionId === this.finale?.question?.id))
      .map(({ cue }) => cue);
  }

  cancelVoice(name, key, roundId) {
    this.voiceCues = this.voiceCues.filter(({ to, cue, roundId: scope }) => scope !== roundId || cue.name !== name ||
      (key != null && to !== key));
  }

  scheduleWarning() {
    this.clock.clear(this.warningTimer);
    if (!warningPhases.has(this.state) || !this.settings.voices?.get("ten-seconds-left")) return;
    const now = this.clock.now();
    const rescue = ["RESCUE_OFFER", "RESCUE"].includes(this.state);
    const scope = this.finale?.question?.id ?? this.round?.id;
    const candidates = this.living().flatMap(({ key }) => {
      const own = this.round?.states?.get(key);
      const eligible = this.finale ? this.finale.scores.has(key) : this.epicActive ? this.round.entrants.includes(key)
        : this.round?.canChange(own);
      const deadline = rescue ? own?.retryUntil : this.deadline;
      const tag = [scope, rescue ? "rescue" : this.state, deadline].join(":");
      return eligible && deadline - now > 8500 && this.warned.get(key) !== tag ? [{ key, deadline, tag }] : [];
    });
    if (!candidates.length) return;
    const at = Math.min(...candidates.map(({ deadline }) => deadline - 10_000));
    const revision = this.revision;
    this.warningTimer = this.clock.set(() => {
      if (revision !== this.revision) return;
      const time = this.clock.now();
      let sent = false;
      for (const { key, deadline, tag } of candidates) {
        if (time < deadline - 10_000 || time >= deadline - 8500) continue;
        this.warned.set(key, tag);
        if (!this.player(key)?.alive || (!this.finale && !this.epicActive && !this.round.canChange(this.round.states.get(key)))) continue;
        sent = Boolean(this.speak("ten-seconds-left", key, {
          phases: rescue ? ["RESCUE_OFFER", "RESCUE"] : [this.state], roundId: this.finale ? undefined : scope,
          questionId: this.finale ? scope : undefined,
          startBy: Math.min(deadline - 500, time + 1500),
        })) || sent;
      }
      if (sent) this.notify();
      this.scheduleWarning();
    }, Math.max(0, Math.ceil(at - now)));
  }

  clearTimers() {
    this.deadlineTask = null;
    this.clock.clear(this.timer);
    this.clock.clear(this.warningTimer);
  }

  nextRound() {
    if (this.result) return;
    const living = this.living();
    if (!living.length) return this.finish("NO_WINNER", []);
    if (living.length === 1) return this.finish("WIN", [living[0].key]);
    if (living.length === 2 || (!this.epicActive && this.number >= this.roundLimit)) return this.startFinale(living);
    if (this.epicActive && this.number >= this.roundLimit) return this.finish("DRAW", living.map(({ key }) => key));
    this.number++;
    if (this.epicActive) return this.openEpicRound(living);
    const plan = planStandardRound(this, living);
    if (!plan) return this.void("CONTENT_UNAVAILABLE");
    this.round = new StandardRound(this, plan);
    this.round.start();
  }

  openEpicRound(living) {
    const plan = planEpicRound(this.catalog, this.used, this.round?.category.id, this.rng);
    if (!plan) return this.void("CONTENT_UNAVAILABLE");
    this.used.add(plan.category.id);
    this.round = { id: this.id + "." + this.number, number: this.number, phase: "epic", category: plan.category,
      epicChoices: plan.choices, entrants: living.map(({ key }) => key), drafts: new Map(), started: this.clock.now() };
    this.speak("round-start", null, { phases: ["INPUT"], roundId: this.round.id });
    this.transition("INPUT", this.rules.finale.epicAnswer, () => this.resolveEpic());
  }

  draft(key, { roundId, seq, text }) {
    const { round } = this;
    if (!this.epicActive || this.state !== "INPUT" || roundId !== round?.id || this.clock.now() >= this.deadline ||
        !round.entrants.includes(key) || !this.player(key)?.alive) return { error: "INPUT_CLOSED" };
    if (!Object.hasOwn(round.epicChoices, text)) return { error: "INVALID_ANSWER" };
    if (seq <= (round.drafts.get(key)?.seq ?? 0)) return { error: "STALE_DRAFT" };
    round.drafts.set(key, { seq, text });
    return { seq, validation: "VALID" };
  }

  resolveEpic() {
    const { round } = this;
    const { rows, ...vote } = resolveEpicRound(round, seeded(this.seed + ":coin:" + round.number), (key) => this.player(key).quit);
    round.rows = rows;
    round.epicVote = vote;
    if (!vote.tied) return this.commitEpic();
    const flipAt = this.clock.now() + this.settings.epicTieHoldMs;
    round.coin = { flipAt, landsAt: flipAt + this.settings.epicFlipMs };
    this.transitionAt("EPIC_TIE", round.coin.landsAt, () => this.commitEpic());
  }

  commitEpic() {
    const { round } = this;
    for (const row of round.rows) {
      const player = this.player(row.key);
      if (player.quit) row.reason = "FORFEIT";
      player.alive = !row.reason;
    }
    this.audit("round", { matchId: this.id, number: round.number, category: round.category.id,
      epic: round.epicVote, results: round.rows.map(({ key, side, reason }) => ({ key, side, reason })) });
    const now = this.clock.now();
    round.eliminationAudio = eliminationTimeline(now, round.rows.filter(({ reason }) => reason && reason !== "FORFEIT").length,
      this.settings.voices, seeded(this.seed + ":elimination-voice:" + this.number));
    if (round.eliminationAudio) this.speak(round.eliminationAudio.name, null, { timeline: round.eliminationAudio, phases: ["REVEAL"] });
    this.transitionAt("REVEAL", round.eliminationAudio?.endsAt ?? now + this.settings.revealMs, () => this.nextRound());
  }

  startFinale(living) {
    this.finale = { scores: new Map(living.map(({ key }) => [key, 0])), cooldowns: new Map(), number: 0 };
    this.speak("math-finale", null, { phases: ["FINAL_COUNTDOWN", "FINAL_QUESTION"] });
    this.finaleCountdown();
  }

  finaleCountdown() {
    this.finale.question = null;
    this.finale.cooldowns.clear();
    this.transition("FINAL_COUNTDOWN", this.rules.finale.countdown, () => {
      this.finale.question = { ...mathQuestion(this.rules.finale, this.rng), id: this.id + ".math." + ++this.finale.number };
      this.transition("FINAL_QUESTION", this.rules.finale.question, () => this.finaleCountdown());
    });
  }

  solve(player, { questionId, answer }) {
    const now = this.clock.now();
    const { finale, rules } = this;
    if (this.state !== "FINAL_QUESTION" || !player.alive || !finale.scores.has(player.key) ||
        finale.question.id !== questionId || now >= this.deadline) return { error: "QUESTION_CLOSED" };
    if ((finale.cooldowns.get(player.key) ?? 0) > now) return { error: "ANSWER_COOLDOWN" };
    if (answer !== finale.question.solution) {
      finale.cooldowns.set(player.key, now + rules.finale.cooldown);
      this.speak("math-incorrect", player.key, { phases: ["FINAL_QUESTION"], questionId, startBy: now + 1500 });
      return { error: "INCORRECT_ANSWER" };
    }
    const score = finale.scores.get(player.key) + 1;
    finale.scores.set(player.key, score);
    if (score < rules.finale.winningScore) this.speak("math-correct", player.key, { phases: ["FINAL_COUNTDOWN", "FINAL_QUESTION"] });
    if (score >= rules.finale.winningScore) this.finish("WIN", [player.key]);
    else this.finaleCountdown();
    return { ok: true };
  }

  action(key, data) {
    const player = this.player(key);
    if (!player || player.quit || !player.connected) return { error: "NOT_ACTIVE" };
    const solving = data.kind === "solve";
    const scope = solving ? data.questionId : data.roundId;
    const receiptKey = JSON.stringify([key, data.requestId]);
    const signature = JSON.stringify(data);
    const prior = this.actionReceipts.get(scope)?.get(receiptKey);
    if (prior) return prior.signature === signature ? prior.result : { error: "REQUEST_REUSED" };
    if (this.result) return { error: "NOT_ACTIVE" };
    if (!solving && (this.finale || this.epicActive || !this.round || scope !== this.round.id)) return { error: "STALE_ROUND" };
    const result = this.commit(() => solving ? this.solve(player, data) : this.round.action(player, data));
    if (result.error === "INSUFFICIENT_POINTS" && !this.voiceCues.some(({ to, cue }) => to === key &&
        cue.name === "insufficient-points" && cue.at + 2500 > this.clock.now())) {
      if (this.speak("insufficient-points", key, { phases: [this.state], roundId: scope })) this.notify();
    }
    if (result.ok || result.error === "INCORRECT_ANSWER") {
      let receipts = this.actionReceipts.get(scope);
      if (!receipts) {
        receipts = new Map();
        this.actionReceipts.set(scope, receipts);
        // Older windows cannot accept commands. Retain the previous one to answer a delayed retry.
        if (this.actionReceipts.size > 2) this.actionReceipts.delete(this.actionReceipts.keys().next().value);
      }
      receipts.set(receiptKey, { signature, result });
      this.lastAction.set(key, { requestId: data.requestId, error: result.error ?? null });
      this.notify();
    }
    return result;
  }

  commit(mutate) {
    this.committing = true;
    try { return mutate(); }
    finally { this.committing = false; }
  }

  forfeit(key, publish = true) {
    const player = this.player(key);
    if (!player || player.quit || this.result) return;
    this.commit(() => {
      // Apply an expired phase before removing an entrant from its answer snapshot.
      while (this.deadlineTask && this.deadline <= this.clock.now()) this.deadlineTask();
      if (this.result) return;
      Object.assign(player, { quit: true, alive: false, connected: false });
      const living = this.living();
      if (this.players.every(({ quit }) => quit)) return this.void("ALL_PLAYERS_LEFT");
      if (this.finale || (this.epicActive && ["EPIC_INTRO", "INPUT"].includes(this.state))) {
        if (this.finale) this.finale.scores.delete(key);
        if (living.length < 2) return this.finish(living.length ? "WIN" : "NO_WINNER", living.map(({ key }) => key));
      }
      if (!this.finale && !this.epicActive) this.round?.depart(key);
      if (!this.epicActive && living.length < 2 && !this.result && this.state !== "REVEAL") {
        this.finish(living.length ? "WIN" : "NO_WINNER", living.map(({ key: id }) => id));
      }
    });
    if (publish) this.notify();
  }

  void(reason) { this.finish("VOID", [], reason); }

  finish(kind, keys, reason = null) {
    if (this.result) return;
    this.result = { kind, keys, reason };
    this.voiceCues = [];
    const resultVoice = { WIN: "winner", DRAW: "match-draw", NO_WINNER: "no-winner" }[kind];
    if (resultVoice) this.speak(resultVoice, null, { phases: ["FINISHED"] });
    this.audit("match:end", { id: this.id, ended: this.clock.now(), result: this.result,
      forcedEvent: this.forcedEvent ? { id: this.forcedEvent, activatedRound: this.forcedEventRound } : null,
      stats: kind === "VOID" ? [] : this.players.filter(({ type }) => type !== "guest").map(({ account, key, quit }) =>
        ({ account, result: keys.includes(key) ? kind : quit ? "FORFEIT" : "LOSS" })) });
    this.transition("FINISHED");
  }

  view(key) {
    const { state, result, round, finale } = this;
    const roster = this.players.map(({ key, number, name, connected, alive, quit }) => ({ key, number, name, connected, alive, quit }));
    const view = { id: this.id, state, deadline: this.deadline, roster, result, roundLimit: this.roundLimit,
      variant: this.epicActive ? "epic" : "standard" };
    if (!this.epicActive && !finale && this.rules.survivalCostEnabled) view.survivalCost = this.rules.survivalCostPerRound;
    const player = this.player(key);
    const lastAction = this.lastAction.get(key);
    if (player && !player.quit) {
      if (!this.epicActive) {
        view.points = player.points;
        view.pointRewardRevision = player.pointRewardRevision;
      }
      if (lastAction) view.lastAction = { ...lastAction };
      if (this.voiceCues.length) view.voiceCues = this.voiceView(key);
    }
    if (finale) return { ...view, finale: {
      scores: Object.fromEntries(finale.scores), winningScore: this.rules.finale.winningScore,
      question: state === "FINAL_QUESTION" ? { id: finale.question.id, text: finale.question.text } : null,
      cooldown: finale.cooldowns.get(key) ?? null,
    } };
    if (!round) return view;
    return { ...view, round: this.epicActive ? this.epicView(key) : round.view(key) };
  }

  epicView(key) {
    const { round, state } = this;
    const reveal = ["REVEAL", "FINISHED"].includes(state) && round.rows;
    const own = round.drafts.get(key);
    const canInput = state === "INPUT" && this.player(key)?.alive && this.clock.now() < this.deadline;
    return { id: round.id, number: round.number, phase: "epic", category: categoryView(round.category),
      own: own ? { ...own, validation: "VALID" } : { text: "", seq: 0, validation: null },
      canInput, lockAt: state === "INPUT" ? this.deadline : null, started: round.started,
      epic: { choices: Object.entries(round.epicChoices).map(([side, { text }]) => ({ side, text })),
        totals: state === "EPIC_TIE" || reveal ? round.epicVote.totals : null,
        winner: reveal ? round.epicVote.winner : null, coin: round.coin ?? null },
      results: reveal ? round.rows.map(({ key, answer, reason }) => ({ key, answer: answer?.text ?? null, reason })) : null,
      eliminationAudio: state === "REVEAL" ? round.eliminationAudio : null,
    };
  }
}
