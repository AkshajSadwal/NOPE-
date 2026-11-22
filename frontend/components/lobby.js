"use client";

import { Check, Copy, DoorOpen, Radio, Users, X, Zap } from "lucide-react";
import { useState } from "react";
import { Timer } from "./timer";
import { AIOpponents } from "./ai-roster";
import { RoomChat } from "./room-chat";
import { message } from "./messages";

export function Lobby({ room, issue, online, reduced, chat }) {
  const [copied, setCopied] = useState("");
  const isPrivate = room.mode === "private";
  const starting = room.state === "RUNNING";
  const host = room.host === room.me;
  const voting = ["VOTING", "COUNTDOWN_GRACE"].includes(room.state) && room.roster.length >= 5;
  const countdown = room.state.startsWith("COUNTDOWN_") && room.state !== "COUNTDOWN_GRACE";
  const grace = room.state === "COUNTDOWN_GRACE";
  const inputs = { roomId: room.id };
  const invite = typeof window !== "undefined" ? new URL("?room=" + room.code + (isPrivate ? "" : "&join=public"), window.location.origin).href : "";

  async function copy(kind) {
    try {
      await navigator.clipboard.writeText(kind === "code" ? room.code : invite);
      setCopied(kind);
    } catch { setCopied("failed"); }
  }
  return <div className="game-layout">
    <section className="panel room-main">
      <div className="section-label"><span className="dot" /> {isPrivate ? "Private room" : "Public matchmaking"}</div>
      <h1>{isPrivate ? "Your lobby" : "The waiting room"}</h1>
      <p className="muted">{isPrivate ? "Share a code or link. The host can start with two players." : "Invite friends to this waiting room. If it fills or starts, their link will find another public lobby."}</p>
      <div className="invite"><strong>{room.code}</strong><div className="invite-buttons">
        <button type="button" className="button secondary" onClick={() => copy("code")}>{copied === "code" ? <Check size={18} /> : <Copy size={18} />} {copied === "code" ? "Copied code" : "Copy code"}</button>
        <button type="button" className="button secondary" onClick={() => copy("link")}>{copied === "link" ? <Check size={18} /> : <Copy size={18} />} {copied === "link" ? "Copied link" : "Copy link"}</button>
      </div></div>
      <label className="sr-only" htmlFor="invite-link">Invite link</label><input id="invite-link" className="invite-link" readOnly value={invite} onFocus={(event) => event.target.select()} />
      {copied === "failed" && <p className="muted" role="status">Clipboard unavailable. Select the invite link above to copy it manually.</p>}
      {room.startError && <p className="notice" role="status">{message(room.startError)}</p>}
      {starting ? <p className="room-note" role="status">Starting match…</p> : isPrivate ? <>
        {host && <div className="room-actions">
          <label>Seat limit<select value={room.capacity} disabled={!online} onChange={(event) => issue("capacity", { ...inputs, capacity: Number(event.target.value) })}>
            {Array.from({ length: 19 }, (_, i) => i + 2).map((capacity) => <option key={capacity} disabled={capacity < room.roster.length}>{capacity}</option>)}
          </select></label>
          <button className="button primary" disabled={!online || room.roster.length < 2} onClick={() => issue("start", inputs)}><Zap size={18} /> Start match</button>
        </div>}
        {!host && <p className="room-note">Waiting for the host to start.</p>}
      </> : <>
        <p className="muted">
          {countdown ? (room.state === "COUNTDOWN_FULL" ? "Lobby full. Your match is about to start." : "Vote passed. Your match is about to start.")
            : grace ? "The roster changed. Voting reopens during this brief pause."
            : voting ? "Vote to start when 75% of players are ready." : "Voting opens with five players. A full lobby starts automatically."}
        </p>
        {room.deadline && <Timer room={room} deadline={room.deadline} caption={grace ? "Countdown reset" : "Match starts in"} />}
        <div className="vote-meter">
          <span><Radio size={16} /> Ready to play</span><strong>{room.yes} / {room.roster.length}</strong>
          <div className="meter"><i style={{ width: (room.yes / room.roster.length * 100) + "%" }} /></div>
        </div>
        {room.roster.length >= 5 && <div className="room-actions vote-actions">
          <button className="button primary" aria-pressed={room.youVoted} disabled={!voting || !online} onClick={() => issue("vote", { ...inputs, yes: true, generation: room.generation })}><Check size={17} /> Yes, start</button>
          <button className="button secondary" aria-pressed={!room.youVoted} disabled={!voting || !online} onClick={() => issue("vote", { ...inputs, yes: false, generation: room.generation })}><X size={17} /> No, wait</button>
          <span className="muted">{countdown ? "Votes locked" : room.roster.length === 10 ? "Full lobby" : room.needed + " yes votes needed"}</span>
        </div>}
      </>}
    </section>
    <div className="game-rail">
    <RoomChat chat={chat} />
    <aside className="panel roster">
      <div className="section-label"><Users size={16} /> Players <b>{room.roster.length}/{room.capacity}</b></div>
      <ul>{room.roster.map(({ key, name, connected }) => <li key={key}>
        <span className={"dot " + (connected ? "" : "gray")} /><span>{name}</span>
        {room.host === key && <em>Host</em>}{room.me === key && <em>You</em>}{!connected && <em>Reconnecting</em>}
      </li>)}</ul>
      <AIOpponents entries={[{ status: "waiting" }]} reduced={reduced} cue={room.roster.length} pettable />
      <button className="button secondary" onClick={() => issue("leave", inputs)} disabled={!online}><DoorOpen size={17} /> Leave lobby</button>
    </aside>
    </div>
  </div>;
}
