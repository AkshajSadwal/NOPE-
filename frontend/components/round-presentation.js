"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useRef, useState } from "react";
import { ScanLine } from "lucide-react";
import { useReducedMotion, useServerTime } from "../hooks/use-presentation-clock";
import { visibleDescription } from "../lib/round-presentation";
import events from "../../backend/game/event-copy.json";
import { Robot } from "./robot";
import { RoomChat } from "./room-chat";
import { AllianceChallenge, ImmunityShield } from "./collision-events";

const EventOrbit = dynamic(() => import("./event-orbit"), { ssr: false });
const titles = new Map(events.events.map(({ id, title }) => [id, title]));

function Selection({ room, selection, still }) {
  const [timeline] = useState(selection);
  const [failed, setFailed] = useState(false);
  const [revealed, setRevealed] = useState(false);
  const onFailure = useCallback(() => setFailed(true), []);
  const { now, clientTime } = room;
  useEffect(() => {
    const reveal = () => setRevealed(true);
    const timer = setTimeout(reveal, Math.max(0, clientTime + timeline.revealAt - now - performance.now()));
    return () => clearTimeout(timer);
  }, [clientTime, now, timeline]);
  const showTitle = revealed || now >= timeline.revealAt;
  return <div className="event-selection" data-revealed={showTitle}>
    <div className="orbit-stage" aria-hidden="true">
      <div className="orbit-fallback">
        {timeline.candidates.length > 1 && <i />}
        {timeline.candidates.length > 2 && <i />}
        <span><ScanLine size={38} /></span>
      </div>
      {!still && !failed && <EventOrbit timeline={timeline} nowAtReceipt={now} receivedAt={clientTime} onFailure={onFailure} />}
    </div>
    <h2 id="round-presentation-title" className="orbit-caption" role="status">
      {showTitle ? titles.get(timeline.selectedId) : "Selecting event…"}
    </h2>
  </div>;
}

function Announcement({ room, timeline, reduced, audio }) {
  const now = useServerTime(room, reduced ? 150 : 45, timeline.endsAt);
  const printing = timeline.audio ? audio?.speaking : now >= timeline.descriptionAt && now < timeline.fullTextAt;
  const exiting = !printing && now >= timeline.endsAt - 550;
  const mode = exiting ? "EXIT" : printing ? "SPEAKING" : "HAPPY";
  const phaseAt = exiting ? timeline.endsAt - 550 : printing ? timeline.descriptionAt : timeline.startedAt;
  const enteredAt = room.clientTime + phaseAt - room.now;
  return <div className="announcement-content">
    <div className="speech-bubble">
      <h2 id="round-presentation-title">{timeline.title}</h2>
      <div className="speech-copy">
        <p className="speech-measure" aria-hidden="true">{timeline.description}</p>
        <p className="speech-words" aria-hidden="true">{reduced ? timeline.description : visibleDescription(timeline, now)}</p>
      </div>
    </div>
    <p className="sr-only" role="status">{timeline.description}</p>
    <Robot mode={mode} wordMs={timeline.wordMs} enteredAt={enteredAt} reduced={reduced} />
  </div>;
}

export function RoundPresentation({ room, round, reduced, leave, online, audio, spin, chat }) {
  const element = useRef(null);
  const still = useReducedMotion(reduced);
  const { selection, announcement } = round;
  const activeAudio = selection ? spin : audio;
  useEffect(() => {
    const dialog = element.current;
    dialog.showModal();
    return () => dialog.close();
  }, []);

  return <dialog ref={element} className="round-modal" aria-labelledby="round-presentation-title"
    onCancel={(event) => event.preventDefault()}>
    <div className="round-modal-main">
      <p className="section-label presentation-kicker">Round {round.number} event</p>
      <div className="event-presentation-stage">
        {selection
          ? <Selection room={room} selection={selection} still={still} />
          : <>
            <Announcement room={room} timeline={announcement} reduced={still} audio={audio} />
            {round.allianceChallenge && <AllianceChallenge />}
          </>}
      </div>
      {room.match.roster.some(({ key, aiImmunity }) => key === room.me && aiImmunity) && <ImmunityShield />}
      <div className="presentation-actions">
        {activeAudio?.canResume && <button className="button secondary" type="button" onClick={activeAudio.resume}>
          {selection ? "Play event sound" : "Play announcement"}
        </button>}
        <button className="presentation-leave" type="button" onClick={leave} disabled={!online}>Leave match</button>
      </div>
    </div>
    {chat && <RoomChat chat={chat} compact />}
  </dialog>;
}
