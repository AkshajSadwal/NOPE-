"use client";

import { useEffect, useEffectEvent, useRef, useState } from "react";
import Link from "next/link";
import { ArrowRight, ArrowUpRight, Crosshair, Hash, Radio, Settings2, Shield, Swords, UserRound, Users, X, Zap } from "lucide-react";
import { Account } from "./account";
import { Arena } from "./arena";
import { Lobby } from "./lobby";
import { message } from "./messages";
import { useLive } from "../hooks/use-live";
import { useAnnouncementAudio } from "../hooks/use-announcement-audio";
import { useReducedMotion } from "../hooks/use-presentation-clock";
import { useRoomChat } from "./room-chat";
import { preloadEventOrbit } from "./round-presentation";
import { Fu } from "./robot";

const seats = Array.from({ length: 19 }, (_, i) => i + 2);

function Home({ busy, join, invite, reduced }) {
  const [create, setCreate] = useState(false);
  return <div className="home">
    <section className="hero">
      <div className="hero-grid" aria-hidden="true"><div /><div /><Crosshair /></div>
      <div className="section-label hero-label"><span className="dot" /> Live multiplayer word game</div>
      <h1>WORD<br /><span>SURVIVAL</span></h1>
      <p>Think fast. Think different.</p>
      <div className="hero-rules">
        <div><Hash size={18} /><div><strong>Pick and lock an answer</strong><span>Watch the AI risk and finish your private quest.</span></div></div>
        <div><Swords size={18} /><div><strong>Talk, bargain, and bluff</strong><span>Use points to buy abilities during the match.</span></div></div>
        <div><Shield size={18} /><div><strong>Budget for survival</strong><span>By default, pay 1 PT after standard-round rewards. Earn enough to cover it before the round ends.</span></div></div>
      </div>
    </section>
    <section className="play-rail" aria-label="Play Word Survival">
      <div className="mascot-welcome"><Fu className="home-robot" reduced={reduced} /><p>Fu<span>Tap to pet</span></p></div>
      <div className="rail-heading"><h2>Play</h2><span className="muted">Guest play available</span></div>
      <button className="quick" disabled={busy} onClick={() => join({ mode: "public" })}>
        <span className="quick-icon"><Zap size={27} fill="currentColor" /></span>
        <span><strong>Quick play</strong><small>Public matchmaking · up to 10</small></span>
        <ArrowUpRight className="quick-arrow" size={24} />
      </button>
      <div className="action-card">
        <button className="action-heading" onClick={() => setCreate(!create)} aria-expanded={create}>
          <span className="action-icon"><Users size={21} /></span><span><strong>Private room</strong><small>Invite 2–20 players</small></span><ArrowRight size={20} />
        </button>
        {create && <form className="create-form" onSubmit={(event) => { event.preventDefault(); join({ mode: "create", capacity: Number(new FormData(event.currentTarget).get("capacity")) }); }}>
          <label>Seat limit<select name="capacity" defaultValue={8}>{seats.map((seat) => <option key={seat}>{seat}</option>)}</select></label>
          <button className="button primary" disabled={busy}>Create room</button>
        </form>}
      </div>
      <form className="action-card join-card" onSubmit={(event) => { event.preventDefault(); join({ mode: "private", code: new FormData(event.currentTarget).get("code") }); }}>
        <label htmlFor="join-code"><Hash size={19} /> Join with a code</label>
        <div><input id="join-code" key={invite} name="code" placeholder="Room code" defaultValue={invite}
          autoComplete="off" maxLength={8} minLength={8} required spellCheck="false" />
          <button className="button secondary" disabled={busy}>Join <ArrowRight size={16} /></button></div>
      </form>
    </section>
  </div>;
}

export default function Arcade() {
  const live = useLive();
  const { room, status, command, error, setError, identity, connection } = live;
  const chat = useRoomChat(room, live);
  const [page, setPage] = useState("home");
  const [info, setInfo] = useState({ loading: true, user: null, accounts: false, google: false });
  const [invite, setInvite] = useState("");
  const [autoInvite, setAutoInvite] = useState(null);
  const autoJoinAttempted = useRef(false);
  const [busy, setBusy] = useState(false);
  const [reduced, setReduced] = useState(false);
  const [muted, setMuted] = useState(false);
  const still = useReducedMotion(reduced);
  const hasSpin = Boolean(room?.spinAudioUrl);
  const spin = useAnnouncementAudio(room?.id, room?.match?.round?.selection?.audio, room, room?.spinAudioUrl,
    { muted, scheduled: true });
  useEffect(() => {
    if (hasSpin && !still) preloadEventOrbit().catch(() => {});
  }, [hasSpin, still]);
  useEffect(() => {
    const stop = new AbortController();
    queueMicrotask(() => {
      if (stop.signal.aborted) return;
      setReduced(localStorage.getItem("ws-reduced-motion") === "true");
      setMuted(localStorage.getItem("ws-sounds-muted") === "true");
      const query = new URLSearchParams(location.search);
      const code = query.get("room")?.trim().toUpperCase() ?? "";
      if (/^[A-F0-9]{8}$/u.test(code)) {
        setInvite(code);
        setAutoInvite({ code, mode: query.get("join") === "public" ? "public" : "private" });
      }
      if (query.has("signin")) setPage("account");
      if (query.has("error")) {
        setPage("account");
        setError(query.get("error") === "GoogleAccountProof" ? "GOOGLE_PROOF_REQUIRED" : "ACCOUNT_UNAVAILABLE");
      }
    });
    fetch("/api/identity", { signal: stop.signal }).then((response) => response.json())
      .then((value) => { if (!stop.signal.aborted) setInfo({ ...value, loading: false }); })
      .catch(() => { if (!stop.signal.aborted) setInfo({ loading: false, user: null, accounts: false, google: false }); });
    return () => stop.abort();
  }, [setError]);

  async function issue(name, payload, quiet = false) {
    const response = await command(name, payload, { connect: name === "join" });
    if (!quiet) setError(response.error ?? null);
    return response;
  }
  async function join(payload) {
    setBusy(true);
    try {
      const result = await issue("join", payload);
      if (!result.error) setPage("home");
      return result;
    } finally { setBusy(false); }
  }
  const joinInvite = useEffectEvent((invite) => {
    join(invite).then((result) => {
      setAutoInvite(null);
      if (!result?.error) {
        setInvite("");
        const url = new URL(window.location.href);
        url.searchParams.delete("room");
        url.searchParams.delete("signin");
        if (url.searchParams.get("join") === "public") url.searchParams.delete("join");
        window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
      }
    });
  });
  useEffect(() => {
    if (!autoInvite || autoJoinAttempted.current || room || page !== "home" || status === "connecting") return;
    autoJoinAttempted.current = true;
    joinInvite(autoInvite);
  }, [autoInvite, page, room, status]);
  function toggleMotion(event) {
    const enabled = event.target.checked;
    setReduced(enabled);
    localStorage.setItem("ws-reduced-motion", String(enabled));
  }
  function toggleSound(event) {
    const enabled = event.target.checked;
    setMuted(enabled);
    localStorage.setItem("ws-sounds-muted", String(enabled));
  }

  return <div className="shell" data-reduced={reduced}>
    <header className="site-header">
      <button className="brand" onClick={() => setPage("home")} aria-label="Word Survival home">
        <span><Crosshair size={22} /></span><strong>WORD<span>SURVIVAL</span></strong>
      </button>
      <nav aria-label="Player controls">
        {info.canAdmin && <a href="/admin" target="_blank" rel="noopener" className="button secondary header-button">Admin</a>}
        {identity && <span className="identity"><span className="dot" /> {identity.name}</span>}
        {!room && <button className="button secondary header-button" disabled={info.loading || busy || status === "connecting"} onClick={() => setPage(page === "account" ? "home" : "account")}><UserRound size={17} /> {info.user ? "Profile" : "Sign in"}</button>}
        <button className="icon-button" aria-label="Settings" aria-pressed={page === "settings"} onClick={() => setPage(page === "settings" ? "home" : "settings")}><Settings2 size={18} /></button>
      </nav>
    </header>
    <main>
      {error && <div className="notice" role="alert"><span>{message(error)}</span><button className="icon-button" onClick={() => setError(null)} aria-label="Dismiss message"><X size={16} /></button></div>}
      {room && status !== "online" && <div className="notice" role="status"><span><Radio size={17} /> {status === "connecting" ? "Connecting…" : message("CONNECTION")}</span>
        {status === "offline" && <button className="button secondary" onClick={() => live.connect().catch((failure) => setError(failure.message))}>Reconnect</button>}
      </div>}
      {page === "settings" && <section className="panel account-panel">
        <button className="icon-button corner" onClick={() => setPage("home")} aria-label="Close settings"><X size={18} /></button>
        <Settings2 size={24} className="accent" /><h1>Settings</h1>
        <label className="setting"><span><strong>Reduce motion</strong><small>Disable transitions and animated effects.</small></span><input type="checkbox" checked={reduced} onChange={toggleMotion} /></label>
        <label className="setting"><span><strong>Mute game audio</strong><small>Silence event sounds and announcements.</small></span><input type="checkbox" checked={muted} onChange={toggleSound} /></label>
        <button className="button secondary" onClick={() => setPage("home")}>Done</button>
      </section>}
      {page === "account" && !room && <Account key={info.user?.id ?? "guest"} info={info} close={() => setPage("home")}
        disconnectIdle={live.disconnectIdle} onNameChange={(name) => setInfo((current) =>
          current.user ? { ...current, user: { ...current.user, name } } : current)} />}
      {room && <div className={page === "settings" ? "behind-settings" : ""} hidden={page === "settings"}>
        {room.match ? <Arena key={room.match.id} {...{ room, connection, issue, reduced, muted, spin, chat }} online={status === "online"} />
          : <Lobby key={room.id} {...{ room, issue, reduced, chat }} online={status === "online"} />}
      </div>}
      {!room && page === "home" && <Home busy={busy || status === "connecting"} {...{ join, invite, reduced }} />}
    </main>
    <footer><Link href="/privacy">Privacy</Link><span><Radio size={14} /> {status === "online" ? "Connected" : status === "connecting" ? "Connecting" : "Real-time multiplayer"}</span></footer>
  </div>;
}
