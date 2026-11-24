import { useAnswerSelection } from "../hooks/use-answer-selection";

export function AnswerSelection({ round, room, online, issue }) {
  const { text: selected, saving, failed, open, choose } = useAnswerSelection({ round, room, online, issue });

  return <div className="answer-form">
    <div className="section-label" id="select-answer-title">Choose your answer</div>
    <div className="answer-options" role="group" aria-labelledby="select-answer-title">
      {round.choices.map((text) => <button className="button secondary" type="button" key={text}
        disabled={!open} aria-pressed={selected === text} onClick={() => choose(text)}>{text}</button>)}
    </div>
    <p className="answer-selection-status" role="status">{!online ? "Offline · last saved choice stands" : !open ? "Answer locked"
      : failed ? "Could not confirm this choice." : saving ? "Saving choice…" : selected ? "Choice saved." : "You can change your choice until time runs out."}</p>
  </div>;
}
