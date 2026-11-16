import { Robot, RobotAvatar } from "./robot";

const labels = {
  waiting: "Waiting for the round",
  thinking: "Thinking",
  submitted: "Answer locked",
  absent: "Sitting this round out",
  copying: "Will copy at reveal",
  copied: "Copied a player’s answer",
  "no-copy": "No answer to copy",
  revealed: "Answer revealed",
};

export function AIOpponents({ entries, reduced, showRobot = true }) {
  const [primary] = entries;
  const mode = primary.reaction ?? (primary.status === "thinking" || primary.status === "copying" ? "thinking" :
    primary.status === "waiting" ? "appearing" : "transition");
  return <div className="ai-roster">
    {showRobot && primary.status !== "absent" && <Robot className="roster-robot" mode={mode} reduced={reduced} />}
    {entries.map(({ status }, index) => <div key={index} className="ai-entry" data-status={status}>
      <RobotAvatar />
      <div><strong>{index === 0 ? "AI opponent" : "Second AI"}</strong><span>{labels[status]}</span></div>
      <b>AI</b>
    </div>)}
  </div>;
}
