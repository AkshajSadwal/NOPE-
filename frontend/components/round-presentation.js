"use client";

import { useEffect, useRef } from "react";
import { useReducedMotion, useServerTime } from "../hooks/use-presentation-clock";
import { progress, visibleDescription, WHEEL_SEGMENTS, wheelAngle, wheelPopup } from "../lib/round-presentation";
import { Robot } from "./robot";
import { RoomChat } from "./room-chat";

const radius = 95;
const edge = 22.5 * Math.PI / 180;
const x = radius * Math.sin(edge);
const y = radius * Math.cos(edge);
const wedge = `M100 100 L${100 - x} ${100 - y} A95 95 0 0 1 ${100 + x} ${100 - y} Z`;

function Wheel({ room, spin, now, reduced, round }) {
  const stopped = now >= spin.stoppedAt;
  const angle = reduced && !stopped ? 0 : wheelAngle(spin, now);
  const exiting = now >= spin.closesAt;
  const mode = exiting ? "EXIT" : stopped ? spin.outcome === "YES" ? "EVENT_YES" : "EVENT_NO" : now < spin.spinAt ? "ROUND_START" : "NERVOUS";
  const enteredAt = room.clientTime + (exiting ? spin.closesAt : spin.stoppedAt) - room.now;
  return <div className="wheel-content">
    <p className="section-label presentation-kicker">Round {round}</p>
    <h2 id="round-presentation-title">EVENT?</h2>
    <div className="wheel-frame" aria-hidden="true">
      <svg className="wheel-disc" viewBox="0 0 200 200" style={{ transform: `rotate(${angle}deg)` }}>
        {WHEEL_SEGMENTS.map((label, index) => <g key={index} transform={`rotate(${index * 45} 100 100)`}>
          <path d={wedge} className={label === "YES" ? "wheel-yes" : "wheel-no"} />
          <text x="100" y="44" textAnchor="middle" dominantBaseline="middle">{label}</text>
        </g>)}
        <circle cx="100" cy="100" r="95" className="wheel-outline" />
      </svg>
      <div className="wheel-hub"><Robot mode={mode} enteredAt={stopped ? enteredAt : undefined} reduced={reduced} /></div>
      <span className="wheel-pointer" hidden={reduced && !stopped} />
    </div>
    <p id="round-presentation-status" className="wheel-status" data-outcome={stopped ? spin.outcome : undefined} role="status">
      {stopped ? spin.outcome === "YES" ? "YES!" : "NO EVENT" : now < spin.spinAt ? "Get ready" : "Spinning"}
    </p>
  </div>;
}

function Announcement({ room, timeline, now, reduced, audio }) {
  const bubble = reduced ? 1 : progress(now, timeline.startedAt, timeline.titleAt + 150);
  const titleProgress = now < timeline.titleAt ? 0 : reduced ? 1 : progress(now, timeline.titleAt, timeline.titleFinishedAt);
  const printing = timeline.audio ? audio?.speaking : now >= timeline.descriptionAt && now < timeline.fullTextAt;
  const exiting = now >= timeline.endsAt - 550;
  const mode = exiting ? "EXIT" : printing ? "SPEAKING" : now < timeline.descriptionAt ? "EVENT_YES" : "HAPPY";
  const phaseAt = exiting ? timeline.endsAt - 550 : printing ? timeline.descriptionAt : now >= timeline.fullTextAt ? timeline.fullTextAt : timeline.startedAt;
  const enteredAt = room.clientTime + phaseAt - room.now;
  const words = visibleDescription(timeline, now);
  return <div className="announcement-content">
    <p className="section-label presentation-kicker">Round event</p>
    <div className="speech-bubble" style={{ opacity: bubble, transform: `translateY(${(1 - bubble) * 12}px)` }}>
      <h2 id="round-presentation-title" style={{ opacity: titleProgress, transform: reduced ? undefined : `translateY(${(1 - titleProgress) * 8}px)` }}>
        {timeline.title}
      </h2>
      <div className="speech-copy">
        <p className="speech-measure" aria-hidden="true">{timeline.description}</p>
        <p className="speech-words" aria-hidden="true">{words}</p>
      </div>
    </div>
    <p id="round-presentation-status" className="sr-only" aria-live="polite">
      {now >= timeline.fullTextAt ? timeline.description : ""}
    </p>
    <Robot mode={mode} wordMs={timeline.wordMs} enteredAt={enteredAt} reduced={reduced} />
  </div>;
}

export function RoundPresentation({ room, round, reduced, leave, online, audio, chat }) {
  const element = useRef(null);
  const still = useReducedMotion(reduced);
  const { spin, announcement } = round;
  const now = useServerTime(room, 32, spin?.endsAt ?? announcement.endsAt);
  const pose = spin && !still ? wheelPopup(spin, now) : null;
  const opacity = pose?.opacity ?? (still || !announcement ? 1 : progress(now, announcement.startedAt, announcement.titleAt));
  useEffect(() => {
    const dialog = element.current;
    dialog.showModal();
    return () => dialog.close();
  }, []);

  return <dialog ref={element} className="round-modal" aria-labelledby="round-presentation-title"
    style={{ opacity, transform: pose ? `scale(${pose.scale})` : undefined }}
    aria-describedby="round-presentation-status" onCancel={(event) => event.preventDefault()}>
    <div className="round-modal-main">
      {spin
        ? <Wheel room={room} spin={spin} now={now} round={round.number} reduced={still} />
        : <Announcement room={room} timeline={announcement} now={now} reduced={still} audio={audio} />}
      {!spin && audio?.canResume && <button className="button secondary" type="button" onClick={audio.resume}>Play announcement</button>}
      <button className="presentation-leave" type="button" onClick={leave} disabled={!online}>Leave match</button>
    </div>
    {chat && <RoomChat chat={chat} compact />}
  </dialog>;
}
