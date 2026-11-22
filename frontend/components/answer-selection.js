import { useRef, useState } from "react";
import { useTime } from "./timer";

export function AnswerSelection({ round, room, online, issue }) {
  const [accepted, setAccepted] = useState(round.own);
  const [pending, setPending] = useState(null);
  const [failed, setFailed] = useState(false);
  const nextSeq = useRef(round.own.seq);
  const remaining = useTime(room, round.lockAt);
  const saved = round.own.seq > accepted.seq ? round.own : accepted;
  const optimistic = pending?.seq > saved.seq ? pending : null;
  const selected = (optimistic ?? saved).text;
  const open = online && round.canInput && remaining > 0;

  async function choose(text) {
    const seq = Math.max(nextSeq.current, round.own.seq) + 1;
    nextSeq.current = seq;
    setPending({ seq, text });
    setFailed(false);
    const response = await issue("draft", { roundId: round.id, seq, text }, true);
    if (!response.error) setAccepted((current) => current.seq < seq ? { seq, text } : current);
    if (nextSeq.current === seq) {
      setPending(null);
      setFailed(Boolean(response.error));
    }
  }

  return <div className="answer-form">
    <div className="section-label" id="select-answer-title">Choose your answer</div>
    <div className="answer-options" role="group" aria-labelledby="select-answer-title">
      {round.choices.map((text) => <button className="button secondary" type="button" key={text}
        disabled={!open} aria-pressed={selected === text} onClick={() => choose(text)}>{text}</button>)}
    </div>
    <p className="answer-selection-status" role="status">{!online ? "Offline · last saved choice stands" : !open ? "Answer locked"
      : failed ? "Could not save. Your last saved choice stands." : optimistic ? "Saving choice…" : selected ? "Choice saved." : "You can change your choice until time runs out."}</p>
  </div>;
}
