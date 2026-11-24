import { useRef, useState } from "react";
import { selectionFeedback } from "../lib/selection-feedback";
import { useTime } from "../components/timer";

export function useAnswerSelection({ round, room, online, issue }) {
  const [accepted, setAccepted] = useState(round.own);
  const [attempt, setAttempt] = useState(null);
  const nextSeq = useRef(round.own.seq);
  const remaining = useTime(room, round.lockAt);
  const open = online && round.canInput && remaining > 0;

  async function choose(text) {
    const seq = Math.max(nextSeq.current, round.own.seq) + 1;
    nextSeq.current = seq;
    setAttempt({ seq, text, inputPhase: round.inputPhase, pending: true });
    const response = await issue("draft", { roundId: round.id, seq, text, inputPhase: round.inputPhase }, true);
    if (!response.error) setAccepted((current) => current.seq < seq ? { seq, text } : current);
    setAttempt((current) => current?.seq === seq ? { seq, inputPhase: current.inputPhase, error: response.error } : current);
  }

  return { ...selectionFeedback(round.own, accepted, attempt?.inputPhase === round.inputPhase ? attempt : null), open, choose };
}
