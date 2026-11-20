import { useRef, useState } from "react";
import { useReducedMotion, useServerTime } from "../hooks/use-presentation-clock";
import { epicCoinPose } from "../lib/epic-presentation";
import { Timer, useTime } from "./timer";

export function EpicChoices({ round, room, online, issue, alive }) {
  const [accepted, setAccepted] = useState(round.own);
  const [pending, setPending] = useState(null);
  const [failed, setFailed] = useState(false);
  const nextSeq = useRef(round.own.seq);
  const remaining = useTime(room, round.lockAt);
  const open = online && round.canInput && remaining > 0;
  const selected = pending?.text ?? accepted.text;

  async function choose(text) {
    const seq = ++nextSeq.current;
    setPending({ seq, text });
    setFailed(false);
    const response = await issue("draft", { roundId: round.id, seq, text }, true);
    if (!response.error) setAccepted((current) => current.seq < seq ? { seq, text } : current);
    if (nextSeq.current === seq) {
      setPending(null);
      setFailed(Boolean(response.error));
    }
  }

  return <>
    <div className="arena-heading">
      <div><div className="section-label category-label">{round.category.topic}</div><h1>{round.category.title}</h1></div>
      <Timer room={room} deadline={round.lockAt} start={round.started} />
    </div>
    <div className="epic-choices" role="group" aria-label="Choose one answer">
      {round.epic.choices.map(({ side, text }) => <button type="button" key={side} className="epic-choice"
        aria-pressed={selected === side} disabled={!open} onClick={() => choose(side)}><b>{side}</b><span>{text}</span></button>)}
    </div>
    <p className="room-note" role="status">{!alive ? "Spectating" : failed ? "Pick could not be saved. Your last saved pick stands."
      : pending ? "Saving pick…" : selected ? `Pick ${selected} saved.` : "Pick the answer you think will get more votes."}</p>
  </>;
}

function EpicCoin({ room, reduced, coin, winner }) {
  const still = useReducedMotion(reduced);
  const now = useServerTime(room, 16, coin.landsAt);
  const { face, angle, height } = epicCoinPose(now, coin, winner, still);
  return <div className="epic-coin-stage" aria-hidden="true">
    {face ? <div className="epic-coin-static">{face}</div> :
      <div className="epic-coin" style={{ transform: `translateY(${-height}px) rotateX(${angle}deg)` }}>
        <span>A</span><span>B</span>
      </div>}
  </div>;
}

export function EpicReveal({ round, room, reduced }) {
  const { choices, totals, winner, coin } = round.epic;
  if (!totals) return null;
  return <div className="epic-reveal">
    <p className="muted">{round.category.title}</p>
    <h2 role="status">{winner ? `Option ${winner} survives` : coin ? "Tied vote · Coin flip" : "Nobody survived"}</h2>
    <div className="epic-choices">
      {choices.map(({ side, text }) => <div className="epic-choice" key={side} data-winner={winner === side}>
        <b>{side}</b><span>{text}</span><small>{totals[side]} {totals[side] === 1 ? "vote" : "votes"}</small>
      </div>)}
    </div>
    {coin && <EpicCoin {...{ room, reduced, coin, winner }} />}
  </div>;
}
