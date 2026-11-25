"use client";

import * as Dialog from "@radix-ui/react-alert-dialog";
import { Coins, Eye, LockKeyhole, MessageCircle, ScanLine, Shield, Target, Trophy, Users, Zap } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useAnnouncementAudio } from "../hooks/use-announcement-audio";
import { useGameplayVoice } from "../hooks/use-gameplay-voice";
import { useMatchAction } from "../hooks/use-match-action";
import { useReducedMotion } from "../hooks/use-presentation-clock";
import { createSpeechAnalysis } from "../lib/speech-mouth";
import { EpicChoices, EpicReveal } from "./epic-round";
import { message, reasons } from "./messages";
import { Robot } from "./robot";
import { RoomChat } from "./room-chat";
import { RoundPresentation } from "./round-presentation";
import { Timer, useTime } from "./timer";

const phases = {
  EVENT_SELECTION: "Event selection", EVENT_ANNOUNCEMENT: "Event announcement",
  CATEGORY_VOTE: "Category vote", BRIEFING: "Briefing",
  DISCUSSION: "Discussion", CHAT_ONLY: "Answers locked", CURSED: "Exclusive extension",
  SECOND_THOUGHTS: "Second Thoughts", RESCUE_OFFER: "Second Chance", RESCUE: "Retry window",
  REVEAL: "Round results", FINAL_COUNTDOWN: "Next question",
  FINAL_QUESTION: "Final Duel", EPIC_INTRO: "Epic Mode", INPUT: "Epic vote", EPIC_TIE: "Coin flip",
};
const tabs = [["arena", "Arena", ScanLine], ["quest", "Quest", Target], ["abilities", "Abilities", Zap], ["chat", "Chat", MessageCircle]];
const abilityDetails = {
  1: "Protects your answer from an AI collision this round.",
  2: "Reveals the first character of Fu’s locked answer privately.",
  3: "Reopens your answer for one retry. Your quest and existing threats still apply.",
  4: "Reveals another answer safe from Fu and the Killer Word.",
  5: "Replaces your quest with a different eligible quest.",
  6: "Protects your points against other players’ quest deductions this round.",
  8: "Privately checks whether the chosen player currently has the specified answer selected.",
  9: "Cancels every quest and closes the shop to the other players for this round.",
  11: "Extends the shared discussion deadline. Existing answer locks still apply.",
};
const survivalWarning = (cost) => "You need at least " + cost + " PT at the end of the round to survive.";
const warnsOnPurchase = (points, price, cost) => cost > 0 && points >= price && points - price < cost;

function QuestPanel({ own, name, answer, act, disabled }) {
  const quest = own?.quest;
  return <section className="panel v2-quest">
    <h2><Target size={17} /> Private quest</h2>
    {quest ? <>
      <strong>{quest.title}</strong><p>{quest.objective}</p>
      {quest.targets.length > 0 && <p>Targets · {quest.targets.map(name).join(", ")}</p>}
      {quest.choices.length > 0 && <p>Assigned · {quest.choices.map(answer).join(" / ")}</p>}
      {quest.category === 4 ? <p className="warn">Required for survival</p> :
        quest.category === 2 ? <p>{quest.effect} Configured amount · {quest.amount}{[17, 24].includes(quest.id) ? "%" : " PT"}</p> :
          <p className="v2-points">+{quest.reward} PT</p>}
    </> : <p className="muted">{own?.questOutcome === "cancelled" ? "Your quest was cancelled." : "No quest available."}</p>}
    {own?.questOutcome && <p className="v2-outcome" role="status">Quest {own.questOutcome}</p>}
    {own?.canReroll && <button type="button" className="button secondary" disabled={disabled} onClick={() => act("freeReroll")}>Free reroll</button>}
    {!!own?.ledger?.length && <ul className="v2-ledger">{own.ledger.map(({ amount, label }, index) => <li key={index}>
      <span>{label}</span><b>{amount > 0 ? "+" : ""}{amount} PT</b>
    </li>)}</ul>}
    {!!own?.notices?.length && <p role="status">{own.notices.join(" ")}</p>}
  </section>;
}

function Shop({ own, choices, targets, name, answer, act, disabled, points, survivalCost }) {
  const [dialog, setDialog] = useState(null);
  const [target, setTarget] = useState("");
  const [option, setOption] = useState("");
  const trigger = useRef(null);
  const selected = own?.abilities.find(({ id }) => id === dialog);
  const spy = selected?.id === 8;
  return <section className="panel v2-shop">
    <h2><Zap size={17} /> Abilities</h2>
    {!own?.abilities.length && <p className="muted">The shop is closed.</p>}
    {own?.abilities.map(({ id, title, cost, reason }) => <div className="v2-ability" key={id}>
      <button className="button secondary" type="button" disabled={disabled || Boolean(reason)}
        onClick={(event) => { trigger.current = event.currentTarget; setDialog(id); setTarget(""); setOption(""); }}><span>{title}</span><b>{cost} PT</b></button>
      {reason && reason !== "ABILITY_CLOSED" && <small className="muted">{message(reason)}</small>}
    </div>)}
    {own?.shield && <p className="accent">AI shield active</p>}
    {own?.vault && <p className="accent">Point Vault active</p>}
    {own?.intel && <p>Intel · AI starts with <strong>{own.intel}</strong></p>}
    {!!own?.safe.length && <p className="v2-safe">Safe answers · {own.safe.map(answer).join(", ")}</p>}
    {own?.spy && <p>Spy · {name(own.spy.target)} / {answer(own.spy.answerId)} · <strong>{own.spy.matches ? "YES" : "NO"}</strong></p>}
    <Dialog.Root open={Boolean(selected)} onOpenChange={(open) => { if (!open) setDialog(null); }}>
      <Dialog.Portal><Dialog.Overlay className="overlay" /><Dialog.Content className="dialog panel v2-purchase"
        onCloseAutoFocus={(event) => { event.preventDefault(); trigger.current?.focus(); }}>
        <Dialog.Title>{selected?.title}</Dialog.Title>
        <Dialog.Description>
          {selected && abilityDetails[selected.id]} Cost {selected?.cost} PT.
          {selected && warnsOnPurchase(points, selected.cost, survivalCost) && <span className="warn">
            {" "}{points === selected.cost ? "This leaves you with 0 PT. " : ""}{survivalWarning(survivalCost)}
          </span>}
        </Dialog.Description>
        {spy && <>
          <label>Player<select value={target} onChange={(event) => setTarget(event.target.value)}>
            <option value="">Choose a player</option>
            {targets.map(({ key }) => <option key={key} value={key}>{name(key)}</option>)}
          </select></label>
          <label>Answer to check<select value={option} onChange={(event) => setOption(event.target.value)}>
            <option value="">Choose an answer</option>
            {choices.map(({ id, text }) => <option key={id} value={id}>{text}</option>)}
          </select></label>
        </>}
        <div className="dialog-actions">
          <Dialog.Cancel className="button secondary">Cancel</Dialog.Cancel>
          <Dialog.Action className="button primary" disabled={disabled || Boolean(selected?.reason) || (spy && (!target || !option))}
            onClick={() => act("purchase", { ability: selected.id, ...(spy && { target, answerId: option }) })}>Confirm purchase</Dialog.Action>
        </div>
      </Dialog.Content></Dialog.Portal>
    </Dialog.Root>
  </section>;
}

function Broker({ remaining, balance, targets, name, act, disabled }) {
  const [target, changeTarget] = useState("");
  const [amount, changeAmount] = useState(1);
  const limit = Math.min(remaining, balance);
  return <form className="v2-broker" onSubmit={(event) => { event.preventDefault(); act("transfer", { target, amount }); }}>
    <h2>Broker transfer</h2><p>{remaining} PT outgoing remaining</p>
    <label>Recipient<select required value={target} onChange={(event) => changeTarget(event.target.value)}>
      <option value="">Choose a player</option>{targets.map(({ key }) => <option key={key} value={key}>{name(key)}</option>)}
    </select></label>
    <label>PT<input type="number" required min={1} max={limit} value={amount} onChange={(event) => changeAmount(Number(event.target.value))} /></label>
    <button className="button secondary" disabled={disabled || !targets.some(({ key }) => key === target) ||
      !Number.isInteger(amount) || amount < 1 || amount > limit}>Send privately</button>
  </form>;
}

function FinalDuel({ finale, room, act, disabled, name }) {
  const [text, setText] = useState("");
  const cooldown = useTime(room, finale.cooldown);
  return <section className="panel v2-center v2-finale">
    <h1>Final Duel</h1><p>First to {finale.winningScore} correct answers wins.</p>
    <ul className="v2-score">{Object.entries(finale.scores).map(([key, score]) => <li key={key}><span>{name(key)}</span><b>{score}</b></li>)}</ul>
    {finale.question ? <>
      <h2>{finale.question.text}</h2>
      {Object.hasOwn(finale.scores, room.me) && <form onSubmit={(event) => {
        event.preventDefault();
        if (/^\d{1,5}$/u.test(text)) act("solve", { questionId: finale.question.id, answer: Number(text) });
      }}>
        <label htmlFor="duel-answer">Your answer</label>
        <input id="duel-answer" inputMode="numeric" pattern="[0-9]{1,5}" maxLength={5} autoComplete="off" value={text}
          onChange={(event) => setText(event.target.value)} disabled={disabled || cooldown > 0} required />
        <button className="button primary" disabled={disabled || cooldown > 0}>Submit</button>
        {cooldown > 0 && <p role="status">Try again in {Math.ceil(cooldown / 1000)}s.</p>}
      </form>}
    </> : <h2>Get ready</h2>}
  </section>;
}

function Results({ round, name }) {
  return <section aria-label="Round answers">
    <h2>Answers revealed</h2>
    {!!round.ai?.length && <p className="warn">Fu chose {round.ai[0]}{round.killer ? " · Killer Word: " + round.killer : ""}</p>}
    <ul className="v2-score">{round.results.map(({ key, answer, reason }) => <li key={key}>
      <span>{name(key)}</span><strong>{answer ?? "—"}</strong><small className={reason ? "warn" : "v2-safe"}>{reason ? reasons[reason] ?? "Eliminated" : "Survived"}</small>
    </li>)}</ul>
    {round.event?.id === 16 && <details open><summary>Revealed answer risks</summary>
      <ul className="v2-score">{round.choices.map(({ id, text, risk }) => <li key={id}><span>{text}</span><b>{Number(risk.toFixed(1))}%</b></li>)}</ul>
    </details>}
  </section>;
}

function SpeakingFu({ audio, reduced, mouth, theme, announcement }) {
  if (!audio.speaking && !audio.canResume && !announcement) return null;
  return <div className="v2-speaking">
    <Robot className="roster-robot" reduced={reduced} theme={theme}
      mode={audio.speaking ? "SPEAKING" : announcement ? "SAD" : "idle"} mouth={mouth} />
    {announcement && <p className="notice" role="status">{announcement}</p>}
    {audio.canResume && <button className="button secondary" onClick={audio.resume}>Play announcement</button>}
  </div>;
}

function PointBalance({ points, rewardRevision = 0, reduced }) {
  const badge = useRef(null);
  const seen = useRef(rewardRevision);
  const still = useReducedMotion(reduced);
  useEffect(() => {
    if (rewardRevision <= seen.current) return;
    seen.current = rewardRevision;
    if (still) return;
    const pulse = badge.current?.animate?.([
      { transform: "scale(1)" }, { transform: "scale(1.12)" }, { transform: "scale(1)" },
    ], { duration: 360, easing: "ease-out" });
    return () => pulse?.cancel();
  }, [rewardRevision, still]);
  return <strong ref={badge} className="v2-points"><Coins size={16} aria-hidden="true" /> {points} PT</strong>;
}

export function Arena({ room, online, connection, issue, reduced, muted, spin, chat }) {
  const { match } = room;
  const { round, state, roster, result, finale } = match;
  const own = match.variant === "standard" ? round?.own : null;
  const epic = match.variant === "epic" && !finale;
  const me = roster.find(({ key }) => key === room.me);
  const [tab, setTab] = useState("arena");
  const { act, disabled, error } = useMatchAction({ scope: finale?.question?.id ?? round?.id,
    phase: state, online, receipt: match.lastAction, issue });
  const choices = round?.choices ?? [];
  const names = new Map(roster.map(({ key, name, number }) => [key, "Player " + number + " · " + name]));
  const name = (key) => names.get(key) ?? "Player";
  const answer = (id) => choices.find((item) => item.id === id)?.text ?? "—";
  const targets = roster.filter(({ key, alive, quit }) => alive && !quit && key !== room.me);
  const [analysis] = useState(createSpeechAnalysis);
  useEffect(() => () => analysis.close(), [analysis]);
  const eventPresentation = state === "EVENT_SELECTION" || state === "EVENT_ANNOUNCEMENT";
  const audio = useGameplayVoice(room, { blocked: eventPresentation || muted, muted, analysis });
  const stopQueuedVoice = audio.stop;
  const stopSpin = spin.stop;
  const handoff = useCallback(() => { stopQueuedVoice(); stopSpin(); }, [stopQueuedVoice, stopSpin]);
  const eventVoice = round?.selection?.announcementAudio ?? round?.announcement?.audio;
  const eventAudio = useAnnouncementAudio(round?.id, eventVoice, room, null,
    { muted, analysis, beforeStart: eventVoice ? handoff : undefined });
  const mouth = analysis.sample;
  const leave = () => issue("leave", { roomId: room.id });

  const choose = (answerId) => act("select", { answerId, window: own.window });
  const lock = () => act("lock", { window: own.window });
  const rescue = own?.rescueOffered && own.abilities.find(({ id }) => id === 3);
  const regular = !epic && !finale && !result;
  const survivalCost = regular && me?.alive && state !== "REVEAL" ? match.survivalCost ?? 0 : 0;
  const bankruptcyAnnouncement = round?.bankruptcyCount > 0
    ? round.bankruptcyCount === 1 ? "Oh no… a player ran out of survival points!"
      : "Oh no… " + round.bankruptcyCount + " players ran out of survival points!"
    : null;
  const clockDeadline = (own?.retryUntil && !own.locked ? own.retryUntil : null) ?? match.deadline;
  const readyCount = round?.readyCount ?? 0;
  const showTab = regular && !eventPresentation && tab !== "arena";
  return <div className="v2-match" data-tab={showTab ? tab : "arena"}>
    <header className="panel v2-match-header">
      <div><span className="section-label">{finale ? "Final Duel" : epic ? "Epic Mode" : "Command Center"}</span>
        <strong>{round ? "Round " + round.number + " of " + match.roundLimit : result ? "Match complete" : "Match"}</strong>
        {round?.phase && round.phase !== "epic" && <span className={"phase " + round.phase}>{round.phase}</span>}</div>
      <div className="v2-match-status">
        {match.points != null && <div className="v2-wallet">
          <PointBalance points={match.points} rewardRevision={match.pointRewardRevision} reduced={reduced} />
          {survivalCost > 0 && <small className="muted">Survival cost −{survivalCost} PT</small>}
        </div>}
        {clockDeadline != null && <Timer room={room} deadline={clockDeadline} caption={phases[state] ?? "Time remaining"} />}
      </div>
    </header>

    {survivalCost > 0 && match.points < survivalCost && <p className="notice v2-feedback" role="status">
      {match.points === 0 ? "You have 0 PT. " : ""}{survivalWarning(survivalCost)}
    </p>}
    {error && <p className="notice v2-feedback" role="alert">{message(error)}</p>}
    <div className={"v2-grid" + (!regular ? " v2-simple" : "")}>
      {regular && <aside className="v2-private">
        <div className="v2-tab-quest"><QuestPanel own={own} {...{ name, answer, act, disabled }} /></div>
        <div className="v2-tab-abilities"><Shop key={round?.id} own={own} points={match.points} survivalCost={survivalCost}
          {...{ choices, targets, name, answer, act, disabled }} /></div>
      </aside>}
      <div className="v2-tab-arena">
        {result ? <section className="panel v2-center terminal">
          <Trophy size={32} className="accent" />
          <h1>{result.kind === "WIN" ? result.keys.includes(room.me) ? "You win!" : name(result.keys[0]) + " wins"
            : result.kind === "DRAW" ? "Shared draw" : result.kind === "NO_WINNER" ? "No winner" : "Match ended early"}</h1>
          {result.reason && <p>{reasons[result.reason]}</p>}
          <SpeakingFu {...{ audio, reduced, mouth }} theme={epic ? "epic" : "standard"} />
          {!!round?.results && <Results round={round} name={name} />}
          {(own?.questOutcome || own?.ledger.length > 0) && <QuestPanel {...{ own, name, answer, act, disabled }} />}
          <button className="button primary" disabled={disabled}
            onClick={() => issue(room.mode === "private" ? "returnLobby" : "requeue", { roomId: room.id })}>
            {room.mode === "private" ? "Return to lobby" : "Play again"}
          </button>
        </section> : finale ? <>
          <FinalDuel key={finale.question?.id ?? "countdown"} {...{ finale, room, act, disabled, name }} />
          <SpeakingFu {...{ audio, reduced, mouth }} />
        </>
          : epic ? <section className="panel v2-center">
            <div className="epic-host"><Robot theme="epic" className="epic-mascot" reduced={reduced}
              mode={audio.speaking ? "SPEAKING" : state === "EPIC_TIE" ? "CURIOUS" : "idle"} mouth={mouth} /></div>
            {state === "EPIC_INTRO" && <><h1>Epic Mode</h1><p>Pick the answer you think most players will choose. The majority advances. A tie goes to a coin flip. Chat is off.</p></>}
            {state === "INPUT" && <EpicChoices key={round.id + ":" + connection} {...{ round, room, online, issue }} alive={me?.alive} />}
            {round?.epic?.totals && <EpicReveal {...{ round, room, reduced }} />}
            {audio.canResume && <button className="button secondary" onClick={audio.resume}>Play announcement</button>}
          </section> : <section className="panel v2-center">
            <div className="v2-center-actions">
              {!me?.alive && <span className="spectator"><Eye size={16} /> Eliminated</span>}
              {own?.quest && <button className="button secondary v2-shortcut" onClick={() => setTab("quest")}>{own.quest.title} · Details</button>}
              {own?.abilities.length > 0 && <button className="button secondary v2-shortcut" onClick={() => setTab("abilities")}>Open abilities</button>}
            </div>
            {eventPresentation && <RoundPresentation key={round.id} {...{ room, round, reduced, leave, online, spin, mouth }} audio={eventAudio} />}
            {round?.event && <article className="event-card"><span className="section-label"><Zap size={15} /> Active event</span>
              <h2>{round.event.title}</h2><p>{round.event.description}</p>
              {round.hints?.blackout && <p className="warn">Blackout active · Quests cancelled</p>}
              {round.hints?.overtime && <p className="accent">Overtime active</p>}
              {round.hints?.aiInitial && <p>AI starts with <strong>{round.hints.aiInitial}</strong></p>}
              {round.hints?.killerInitial && <p className="warn">Killer Word starts with <strong>{round.hints.killerInitial}</strong></p>}
              {round.hints?.safe && <p className="v2-safe">AI-safe answer · {round.hints.safe}</p>}
            </article>}
            {!eventPresentation && <SpeakingFu {...{ audio, reduced, mouth }} announcement={bankruptcyAnnouncement} />}
            {state === "CATEGORY_VOTE" && <section><h1>Vote for a category</h1><div className="v2-answers">
              {round.options.map(({ id, title, count }) => <button key={id} className="button secondary" disabled={disabled || !round.canVote || !!round.ballot}
                aria-pressed={round.ballot === id} onClick={() => act("categoryVote", { categoryId: id })}>{title} · {count} answers</button>)}
            </div></section>}
            {round?.category && <div className="arena-heading"><div><span className="section-label">{round.category.topic}</span><h1>{round.category.title}</h1>
              <p className="muted">{choices.length} possible answers</p></div></div>}
            {state === "SECOND_THOUGHTS" && <p className="notice" role="status">A collision was detected. Unlocked players may change their answer.</p>}
            {state === "CURSED" && <p className="notice">An exclusive answer window is open.</p>}
            {state === "CHAT_ONLY" && <p className="notice">Answer selection is closed. Discussion is still open.</p>}
            {rescue && <div className="notice" role="status"><p>Second Chance · Retry your answer for {rescue.cost} PT.</p>
              {warnsOnPurchase(match.points, rescue.cost, survivalCost) && <p className="warn">
                {match.points === rescue.cost ? "This leaves you with 0 PT. " : ""}{survivalWarning(survivalCost)}
              </p>}
              <button className="button primary" disabled={disabled || Boolean(rescue.reason)} onClick={() => act("purchase", { ability: 3 })}>Buy Second Chance</button>
              <button className="button secondary" disabled={disabled} onClick={() => act("decline")}>Decline</button></div>}
            {own?.retryUntil > 0 && <p className="notice">Choose and lock your retry answer.</p>}
            {round?.results ? <Results round={round} name={name} /> : !!choices.length && <div className="v2-answers" role="group" aria-label="Choose an answer">
              {choices.map(({ id, text, risk, high }) => <button type="button" key={id} disabled={disabled || !own?.canInput} aria-pressed={own?.answerId === id}
                onClick={() => choose(id)} className="button secondary">
                <span>{text}</span>{risk != null && <small className={high ? "warn" : risk === 0 ? "v2-safe" : "muted"}>{high ? "High risk · " : ""}{Number(risk.toFixed(1))}%</small>}
                {own?.safe.includes(id) && <small className="v2-safe">Safe from Fu and the Killer Word</small>}
              </button>)}
            </div>}
            {own && ["DISCUSSION", "CURSED", "SECOND_THOUGHTS", "RESCUE", "RESCUE_OFFER"].includes(state) && <div className="v2-lock">
              <button type="button" className="button primary" onClick={lock} disabled={disabled || !own.canInput || !own.answerId}>
                <LockKeyhole size={16} /> {own.locked ? "Answer locked" : "Lock answer"}
              </button>
              <button type="button" className="button secondary" onClick={() => act("ready", { ready: !own.ready })}
                disabled={disabled || !own.canReady} aria-pressed={own.ready}>{own.ready ? "Ready · Undo" : "Ready"}</button>
              {state === "DISCUSSION" && <p className="muted">{round.earlyFinish
                ? readyCount + " ready · Everyone must lock and be ready to finish early."
                : "Discussion continues until the deadline."}</p>}
            </div>}
            {!!own?.monitored.length && <ul className="v2-score">{own.monitored.map(({ key, answer }) => <li key={key}><span>{name(key)}</span><strong>{answer ?? "—"}</strong></li>)}</ul>}
            {!!round?.openQuests?.length && <section><h2>Open Secrets</h2><ul className="v2-score">{round.openQuests.map(({ key, quest }) =>
              <li key={key}><span>{name(key)}</span><strong>{quest.title}</strong><small>{quest.objective}{quest.targets.length > 0 ? " · " + quest.targets.map(name).join(", ") : ""}
                {quest.choices.length > 0 ? " · " + quest.choices.map(answer).join(", ") : ""}</small></li>)}</ul></section>}
            {own?.brokerRemaining != null && <Broker key={round.id} remaining={own.brokerRemaining} balance={match.points}
              {...{ targets, name, act, disabled }} />}
          </section>}
      </div>
      <aside className="v2-social">
        <section className="panel roster">
          <h2 className="section-label"><Users size={16} /> Players</h2>
          <ul>{roster.map(({ key, connected, alive, quit, number }) => <li key={key} className={alive ? "" : "eliminated"}>
            <Shield size={15} aria-hidden="true" /><span>{name(key)}</span>{!connected && !quit && <em>Offline</em>}
            {key === room.me ? <em>You</em> : room.chatScope && me?.alive === alive && !quit && <button className="icon-button" type="button"
              aria-label={"Private message to " + name(key)} onClick={() => { chat.edit("@player" + number + " "); setTab("chat"); }}>
              <MessageCircle size={15} aria-hidden="true" /></button>}
          </li>)}</ul>
          <button className="button secondary" disabled={!online} onClick={leave}>{result ? "Leave room" : "Leave match"}</button>
        </section>
        {room.chatEnabled && <RoomChat chat={chat} panel />}
      </aside>
    </div>
    {regular && <nav className="v2-tabs" aria-label="Match panels">
      {tabs.map(([id, label, Icon]) => <button type="button" key={id} aria-current={tab === id ? "page" : undefined}
        onClick={() => setTab(id)}><Icon size={17} aria-hidden="true" />{label}</button>)}
    </nav>}
  </div>;
}
