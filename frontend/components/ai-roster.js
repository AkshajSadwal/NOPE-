import { Robot, RobotAvatar } from "./robot";
import { aiCharacterMode } from "../lib/mascot-controller";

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

export function AIOpponents({ entries, reduced, showRobot = true, phase, multipleCollisions, cue }) {
  const [primary] = entries;
  const mode = aiCharacterMode(primary, { phase, multipleCollisions });
  return <div className="ai-roster">
    {showRobot && primary.status !== "absent" && <Robot className="roster-robot" mode={mode} reduced={reduced} cue={cue} />}
    {entries.map((entry, index) => <div key={index} className="ai-entry" data-status={entry.status}>
      <RobotAvatar mode={aiCharacterMode(entry, { phase, multipleCollisions })} />
      <div><strong>{index === 0 ? "AI opponent" : "Second AI"}</strong><span>{labels[entry.status]}{entry.status === "submitted" && <small className="ai-waiting">Waiting for reveal</small>}</span></div>
      <b>AI</b>
    </div>)}
  </div>;
}
