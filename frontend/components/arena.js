"use client";

import * as AlertDialog from "@radix-ui/react-alert-dialog";
import { Activity, Check, CircleHelp, DoorOpen, Eye, LockKeyhole, ScanLine, Shield, Trophy, Users, X, Zap } from "lucide-react";
import { useRef, useState } from "react";
import { reasons } from "./messages";
import { Timer, useTime } from "./timer";
import { AIOpponents } from "./ai-roster";
import { Robot, RobotAvatar } from "./robot";
import { RoundPresentation } from "./round-presentation";
import { RoomChat } from "./room-chat";
import { EpicChoices, EpicReveal } from "./epic-round";
import { AnswerSelection } from "./answer-selection";
import { AllianceChallenge, AllianceSuccess, ImmunityShield, MatchDetected } from "./collision-events";
import { useAnnouncementAudio } from "../hooks/use-announcement-audio";
import { MAX_ANSWER_LENGTH } from "../../shared/answers";

const playable = ["INPUT", "CURSED", "LOCKED", "SECOND_THOUGHTS"];

function Draft({ round, room, online, issue }) {
  const [local, setLocal] = useState(null);
  const seq = useRef(round.own.seq);
  const remaining = useTime(room, round.lockAt);
  const isOpen = online && round.canInput && remaining > 0;
  const matchingAssist = local?.withAssist === Boolean(round.assist);
  const newer = local && local.inputPhase === round.inputPhase && local.seq > round.own.seq;
  const text = newer && matchingAssist ? local.text : round.own.text;
  const validation = newer && matchingAssist ? local.validation : round.own.validation;
  const sync = newer && matchingAssist ? local.sync : "Synced";

  async function edit(value) {
    const sequence = Math.max(seq.current, round.own.seq) + 1;
    seq.current = sequence;
    setLocal({ text: value, seq: sequence, inputPhase: round.inputPhase, sync: "Saving…", withAssist: Boolean(round.assist) });
    const response = await issue("draft", { roundId: round.id, seq: sequence, text: value, inputPhase: round.inputPhase }, true);
    setLocal((current) => current?.seq === sequence ? {
      ...current, validation: response.validation, sync: response.error ? "Unsynced" : "Synced",
    } : current);
  }
  return <div className="answer-form">
    <label htmlFor="answer">Your answer <span className={"sync " + (sync === "Unsynced" ? "warn" : "")}>{isOpen ? sync : "Locked"}</span></label>
    <input id="answer" value={text} onChange={(event) => edit(event.target.value)} placeholder="Type an answer…" disabled={!isOpen}
      maxLength={MAX_ANSWER_LENGTH} autoComplete="off" autoCorrect="off" spellCheck="false" enterKeyHint="done" />
    <div className="answer-status" role="status">
      {validation === "VALID" && <><Check size={16} className="accent" /> Valid answer</>}
      {validation === "ANSWER_ASSIST_NOT_PERMITTED" && <><X size={16} className="warn" /> Choose from your revealed answers.</>}
      {validation === "INVALID_ANSWER" && <><X size={16} className="warn" /> Outside the category</>}
      {(!validation || validation === "EMPTY_ANSWER") && (isOpen ? "Your last synced answer is used when time runs out." : "Your answer window has closed.")}
    </div>
    {round.assist ? <div className="assist">
      <div className="section-label"><CircleHelp size={16} /> Answer Assist active</div>
      <div className="chips">{round.assist.map((answer) => <button key={answer} className="chip" disabled={!isOpen}
        aria-pressed={answer === text} onClick={() => edit(answer)}>{answer}</button>)}</div>
    </div> : round.assistEnabled && isOpen && <AlertDialog.Root>
      <AlertDialog.Trigger className="text-button assist-trigger"><CircleHelp size={17} /> Show Half the Answers</AlertDialog.Trigger>
      <AlertDialog.Portal>
        <AlertDialog.Overlay className="overlay" />
        <AlertDialog.Content className="dialog panel">
          <AlertDialog.Title>Activate Answer Assist?</AlertDialog.Title>
          <AlertDialog.Description>See {Math.ceil(round.category.count / 2)} valid answers. You can only use those answers for the rest of this round. The timer keeps running.</AlertDialog.Description>
          <div className="dialog-actions">
            <AlertDialog.Cancel className="button secondary">Cancel</AlertDialog.Cancel>
          <AlertDialog.Action className="button primary" onClick={() => issue("assist", { roundId: round.id, inputPhase: round.inputPhase })}>Show answers</AlertDialog.Action>
          </div>
        </AlertDialog.Content>
      </AlertDialog.Portal>
    </AlertDialog.Root>}
  </div>;
}

function EventCard({ event, name }) {
  if (!event) return null;
  const { hints } = event;
  return <aside className="event-card">
    <div className="section-label"><Zap size={15} /> Round event</div>
    <h2>{event.title}</h2><p>{event.description}</p>
    {event.role && <strong className="event-hint">{event.id === 1 ? "Revived" : "Selected"} · {name(event.role)}</strong>}
    {hints?.leak && <strong className="event-hint">The AI will skip “{hints.leak}”</strong>}
    {hints?.initial && <strong className="event-hint">The AI answer starts with “{hints.initial}”</strong>}
    {!!hints?.exclusions?.length && <strong className="event-hint">AI-excluded answers · {hints.exclusions.join(", ")}</strong>}
    {!!hints?.jackpots?.length && <strong className="event-hint">Jackpot · {hints.jackpots.map(name).join(", ")}</strong>}
    {event.id === 17 && hints && <strong className="event-hint">Answers lock two seconds before the reveal.</strong>}
  </aside>;
}

function Special({ room, match, name, online, issue }) {
  const { state, round } = match;
  const [guess, setGuess] = useState("");
  const isPrediction = state === "PREDICT";
  const categoryVote = state === "CATEGORY_VOTE";
  const fateVoting = state === "FATE_VOTE";
  const remaining = useTime(room, fateVoting ? match.deadline : null);
  const closed = fateVoting && remaining <= 0;
  const cast = (value) => issue("ballot", { roundId: round.id, stage: state, value });
  let voteStatus = "Watching this vote.";
  if (round.ballot != null) voteStatus = "Your choice is locked.";
  else if (closed) voteStatus = "Voting has closed. Waiting for the result.";
  else if (fateVoting && !round.targets.length) voteStatus = "There are no survivors to vote for.";
  else if (fateVoting && round.targets.includes(room.me)) voteStatus = "You survived the answer phase. The vote can still eliminate you.";
  return <section>
    <h1>{isPrediction ? "Guess the answer count" : categoryVote ? "Pick the category" : "The eliminated decide"}</h1>
    <p className="muted">{isPrediction ? "The closest guesses win the jackpot." : categoryVote
      ? "Vote for the category you want to play." : round.canVote
        ? "You were eliminated this round. You can vote to take one survivor with you."
        : "Players eliminated this round can vote to take one survivor with them."}</p>
    <Timer room={room} deadline={match.deadline} caption={isPrediction ? "Prediction closes in" : "Voting closes in"} />
    {round.canVote && round.ballot === null && !closed ? (
      isPrediction ? <form className="room-actions" onSubmit={(event) => { event.preventDefault(); cast(Number(guess)); }}>
        <label>Your guess<input type="number" min={1} max={80} required value={guess} onChange={(event) => setGuess(event.target.value)} /></label>
        <button className="button primary" disabled={!online}>Lock guess</button>
      </form> : <div className="ballots">
        {(categoryVote ? round.options.map(({ id, title, count }) => ({ id, title, detail: count + " possible answers" }))
          : round.targets.map((key) => ({ id: key, title: name(key), detail: "Surviving player" })))
          .map(({ id, title, detail }) => <button key={id} className="ballot" disabled={!online} onClick={() => cast(id)}>
            <strong>{title}</strong><small>{detail}</small>
          </button>)}
      </div>
    ) : <p className="room-note">{voteStatus}</p>}
    <p className="muted">{round.votesCast} {isPrediction ? "guesses" : "votes"} locked</p>
  </section>;
}

function Reveal({ round, name, ownKey }) {
  if (!round?.results) return null;
  return <>
    {round.allianceResult?.outcome === "ALLIANCE_SUCCESS" && <AllianceSuccess own={ownKey === round.allianceResult.key} name={name(round.allianceResult.key)} />}
    <div className="result-list">
      {round.ai.map((answer, i) => <div className="result-row ai-row" key={"ai-" + i}>
        <RobotAvatar mode={round.competitors[i]?.reaction === "success" ? "CELEBRATING" : "SAD"} /> <strong>{i === 0 ? "Fu" : "Second AI"}</strong><span>{answer}</span>
        <small>{round.competitors[i]?.status === "copied" ? "Copied a player’s answer" : "AI pick"}</small>
      </div>)}
      {round.results.map(({ key, answer, reason, saved, aiMatch, humanMatches, aiImmunityUsed, allianceEarned }) => <div className="result-row" key={key}>
        {reason ? <X className="warn" size={19} /> : <Check className="accent" size={19} />}
        <strong>{name(key)}</strong><span className={reason === "ANSWER_COLLISION" ? "warn" : ""}>{answer ?? "—"}</span>
        <small>{reason === "ANSWER_COLLISION" ? aiMatch && humanMatches ? "Matched players and AI" : aiMatch ? "Matched AI" : "Matched another player"
          : reason ? reasons[reason] ?? reason : aiImmunityUsed ? "AI immunity blocked the collision"
            : allianceEarned ? "Survived the human alliance" : saved ? "Saved by the event" : "Survived"}</small>
      </div>)}
    </div>
    {round.allianceResult && round.allianceResult.outcome !== "ALLIANCE_SUCCESS" && <p className="event-hint">
      Alliance challenge · {name(round.allianceResult.key)} · {round.allianceResult.outcome === "UNIQUE_ANSWER"
        ? "Unique answer. No immunity earned." : reasons[round.allianceResult.outcome] ?? "No immunity earned."}
    </p>}
    {round.trap && <p className="event-hint">Killer Word · {round.trap}</p>}
    {round.fateTarget && <p className="event-hint">Vote eliminated · {name(round.fateTarget)}</p>}
    {round.lottery && <p className="event-hint">Lottery champion · {name(round.lottery)}</p>}
  </>;
}

export function Arena({ room, online, connection, issue, reduced, muted, spin, chat }) {
  const [dismissedNotice, setDismissedNotice] = useState(null);
  const [returning, setReturning] = useState(false);
  const { match } = room;
  const { round, state, roster, result } = match;
  const epic = match.variant === "epic";
  const epicIntro = state === "EPIC_INTRO";
  const me = roster.find(({ key }) => key === room.me);
  const name = (key) => roster.find((person) => person.key === key)?.name ?? "Player";
  const survivors = roster.filter(({ alive }) => alive).length;
  const scoring = state === "REVEAL" || state === "FINISHED";
  const presenting = state === "EVENT_SELECTION" || state === "EVENT_ANNOUNCEMENT";
  const voice = round?.announcement?.audio ?? round?.eliminationAudio;
  const audio = useAnnouncementAudio(round?.id, voice, room, round?.selection?.audioUrl, { muted });
  const leave = () => issue("leave", { roomId: room.id });
  const returnToPlay = async () => {
    if (returning) return;
    setReturning(true);
    try {
      await issue(room.mode === "private" ? "returnLobby" : "requeue", { roomId: room.id });
    } finally {
      setReturning(false);
    }
  };
  return <div className="game-layout">
    <section className="panel room-main arena-main" data-reconsidering={state === "SECOND_THOUGHTS" ? true : undefined}>
      <div className="arena-top">
        <div className="section-label"><Activity size={16} /> {epic ? `Epic · Round ${round?.number ?? 1} of ${match.roundLimit}` : round ? "Round " + round.number : "Match"}
          {!epic && round && <span className={"phase " + round.phase}>{round.phase}</span>}</div>
        {!me?.alive && !result && !(state === "FATE_VOTE" && round.canVote) && <span className="spectator"><Eye size={16} /> Spectating</span>}
      </div>
      {epic && <div className={"epic-host" + (epicIntro ? " epic-intro" : "")}>
        <Robot theme="epic" className="epic-mascot" reduced={reduced}
          mode={audio.speaking ? "SPEAKING" : scoring ? "HAPPY" : state === "EPIC_TIE" ? "CURIOUS" : "idle"} />
        {epicIntro && <div role="status"><h1>Epic Mode</h1>
          <p>Pick what you think most players will choose. The majority survives. A tie goes to a coin flip. You have 15 seconds. Chat is off.</p>
        </div>}
        {audio.canResume && <button type="button" className="button secondary" onClick={audio.resume}>Play announcement</button>}
      </div>}
      {presenting && <RoundPresentation key={round.id} {...{ room, round, reduced, leave, online, audio, spin, chat }} />}
      {["PREDICT", "CATEGORY_VOTE", "FATE_VOTE"].includes(state) && <Special key={round.id + state} {...{ room, match, name, online, issue }} />}
      {epic && state === "INPUT" && <EpicChoices key={round.id + ":" + connection} {...{ round, room, online, issue }} alive={me?.alive} />}
      {epic && round?.epic?.totals && <EpicReveal key={round.id} {...{ round, room, reduced }} />}
      {!epic && playable.includes(state) && round.category && <>
        {round.reconsideration && <MatchDetected live={me?.alive} />}
        {round.allianceChallenge && <AllianceChallenge compact />}
        {round.event?.notice && dismissedNotice !== round.id && <div className="notice" role="status">
          <span>{round.event.notice}</span>
          <button className="icon-button" onClick={() => setDismissedNotice(round.id)} aria-label="Dismiss category vote result"><X size={16} /></button>
        </div>}
        <div className="arena-heading">
          <div><div className="section-label category-label"><ScanLine size={16} /> {round.category.topic}</div>
            <h1>{round.category.title}</h1>
            <p className="muted"><strong className="accent">{round.category.count}</strong> possible answers {round.category.fixture && <span className="fixture">Demo category</span>}</p>
          </div>
          <Timer room={room} deadline={state === "CURSED" || state === "LOCKED" ? round.revealAt : round.event?.id === 17 ? round.revealAt : match.deadline}
            start={round.reconsideration?.startedAt ?? round.started} caption={state === "SECOND_THOUGHTS" ? "Reconsideration time"
              : state === "LOCKED" ? "Revealing in" : state === "CURSED" ? "Cursed time" : "Time remaining"} />
        </div>
        {me?.alive ? (round.inputMode === "SELECT"
          ? <AnswerSelection key={round.id + ":" + connection} {...{ round, room, online, issue }} />
          : <Draft key={round.id + ":" + connection} {...{ round, room, online, issue }} />) :
          <p className="room-note"><Eye size={17} /> Watch the reveal when all answers lock.</p>}
        {!!round.drafts.length && <div className="drafts">
          <div className="section-label"><Eye size={15} /> Visible live drafts</div>
          {round.drafts.map(({ key, text }) => <p key={key}><strong>{name(key)}</strong><span>{text || "—"}</span></p>)}
        </div>}
      </>}
      {scoring && <>
        {result ? <div className="terminal">
          <Trophy size={32} className="accent" />
          <h1>{result.kind === "WIN" ? result.keys.includes(room.me) ? "You survived." : name(result.keys[0]) + " wins." :
            result.kind === "DRAW" ? result.reason === "EPIC_NO_SURVIVORS" ? "No winner." : "Shared draw." : "Match ended early."}</h1>
          {result.reason !== "EPIC_NO_SURVIVORS" && <p className="muted">{result.kind === "DRAW" ? result.keys.map(name).join(", ") :
            result.kind === "VOID" ? reasons[result.reason] ?? "This match was voided." : "Last human standing"}</p>}
          <div className="room-actions">
            <button className="button primary" onClick={returnToPlay} disabled={!online || returning}>
              {room.mode === "private" ? "Return to lobby" : "Queue again"}
            </button>
          </div>
        </div> : <>
          {!epic && <><h1>Answers revealed</h1><p className="muted">{round.category.title} · {survivors} surviving {survivors === 1 ? "player" : "players"}</p></>}
          <Timer room={room} deadline={match.deadline} caption={survivors <= 1 || (epic && round.number === match.roundLimit) ? "Results in" : "Next round in"} />
        </>}
        {!epic && round?.eliminationAudio && <div className="reveal-voice">
          <Robot className="roster-robot" mode={audio.speaking ? "SPEAKING" : "HAPPY"} reduced={reduced} />
          {audio.canResume && <button type="button" className="button secondary" onClick={audio.resume}>Play announcement</button>}
        </div>}
        <Reveal round={round} name={name} ownKey={room.me} />
      </>}
      {!presenting && <EventCard event={round?.event} name={name} />}
    </section>
    <div className="game-rail">
    {!epic && !presenting && <RoomChat chat={chat} />}
    <aside className="panel roster">
      <div className="section-label"><Users size={16} /> Survivors <b>{survivors}/{roster.length}</b></div>
      <ul>{roster.map(({ key, name: label, connected, alive, quit, aiImmunity }) => <li key={key} className={alive ? "" : "eliminated"}>
        {alive ? <Shield size={15} className="accent" /> : <LockKeyhole size={15} />} <span>{label}</span>
        {room.me === key && <em>You</em>}{!connected && alive && <em>Offline</em>}{quit && <em>Left</em>}
        {aiImmunity && <ImmunityShield compact />}
      </li>)}</ul>
      {!epic && round && <AIOpponents key={round.id} entries={round.competitors} reduced={reduced} showRobot={!presenting && !round.eliminationAudio}
        phase={state} multipleCollisions={(round.results?.filter((row) => row.humanMatches > 0).length ?? 0) > 1} />}
      <button className="button secondary" onClick={leave} disabled={!online || returning}>
        <DoorOpen size={17} /> {result ? (room.mode === "private" ? "Leave room" : "Back to home") : "Leave match"}
      </button>
    </aside>
    </div>
  </div>;
}
