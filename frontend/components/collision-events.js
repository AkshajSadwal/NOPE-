import { ShieldCheck, TriangleAlert, Users } from "lucide-react";

const immunityInfo = "Protected against AI answer collisions for this round only. Human collisions can still eliminate you.";

export function AllianceChallenge({ compact = false }) {
  return <aside className="collision-event" role="status">
    <Users aria-hidden="true" size={20} />
    <div><strong>{compact ? "YOUR ALLIANCE CHALLENGE" : "YOU HAVE BEEN CHOSEN"}</strong>
      <p>{compact ? "Match a human for immunity next round. An AI match eliminates you."
        : "Find another human with the same answer and survive the collision to earn AI immunity next round. Match the AI and you're eliminated. Play carefully."}</p></div>
  </aside>;
}

export function MatchDetected({ live }) {
  return <aside className="collision-event match-detected" role="status">
    <TriangleAlert aria-hidden="true" size={22} />
    <div><strong>MATCH DETECTED!</strong>
      <p>{live ? <>Uh-oh! Someone&apos;s thinking alike! A match has been detected, but identities remain classified. You&apos;ve got <b>10 seconds</b> to change your answer. Trust your gut or die wondering!</>
        : "A match was detected. Players have 10 extra seconds to reconsider."}</p></div>
  </aside>;
}

export function ImmunityShield({ compact = false }) {
  return <span className={"immunity-shield" + (compact ? " immunity-shield-compact" : "")} title={immunityInfo}>
    <ShieldCheck aria-hidden="true" size={15} /> AI IMMUNITY<span className="sr-only">. {immunityInfo}</span>
  </span>;
}

export function AllianceSuccess({ own, name }) {
  return <aside className="collision-event" role="status">
    <ShieldCheck aria-hidden="true" size={21} />
    <div><strong>ALLIANCE SUCCESSFUL</strong>
      <p>{own ? "You survived the collision and earned AI immunity for the next round. Don't get comfortable—other players can still eliminate you."
        : `${name} survived the alliance and earned AI immunity for the next round.`}</p></div>
  </aside>;
}
