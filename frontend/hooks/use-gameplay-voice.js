"use client";

import { useEffect, useRef, useState } from "react";
import { nextVoiceCue } from "../lib/voice-queue";
import { useAnnouncementAudio } from "./use-announcement-audio";

const empty = [];
const STORAGE = "ws-voice-cues";

export function useGameplayVoice(room, { blocked, muted, analysis }) {
  const { id, voiceCues = empty } = room.match;
  const [active, setActive] = useState(null);
  const consumed = useRef(null);
  const audio = useAnnouncementAudio(id + ":" + active?.cue.id, blocked ? null : active?.timeline, room, null, { muted, analysis });
  const { state, stop } = audio;

  useEffect(() => {
    let timer;
    function reconcile() {
      if (!consumed.current) {
        let saved;
        try { saved = JSON.parse(sessionStorage.getItem(STORAGE)); } catch { /* Session storage is optional. */ }
        consumed.current = new Set(saved?.match === id ? saved.played : []);
      }
      if (blocked) {
        if (active) { stop(); setActive(null); }
        return;
      }
      const now = room.now + Math.max(0, performance.now() - (room.presentationTime ?? room.clientTime));
      const next = nextVoiceCue(voiceCues, now, consumed.current);
      const valid = active && state !== "ended" && active.timeline.endsAt > now &&
        (state !== "blocked" || active.cue.startBy > now) && voiceCues.some(({ id }) => id === active.cue.id);
      if (next && (!valid || next.priority > active.cue.priority)) {
        if (active) stop();
        consumed.current.add(next.id);
        try { sessionStorage.setItem(STORAGE, JSON.stringify({ match: id, played: [...consumed.current].slice(-128) })); } catch { /* Optional cache. */ }
        const timeline = next.timeline ?? { url: next.url, durationMs: next.durationMs, startedAt: now,
          endsAt: now + next.durationMs + 1000 };
        setActive({ cue: next, timeline });
        return;
      }
      if (active && !valid) { stop(); setActive(null); }
      const nextAt = Math.min(...voiceCues.filter((cue) => cue.at > now && !consumed.current.has(cue.id)).map(({ at }) => at),
        valid && state === "blocked" ? active.cue.startBy : Infinity);
      if (Number.isFinite(nextAt)) timer = setTimeout(reconcile, Math.max(1, Math.ceil(nextAt - now)));
    }
    timer = setTimeout(reconcile, 0);
    return () => clearTimeout(timer);
  }, [id, voiceCues, active, state, stop, blocked, room.now, room.clientTime, room.presentationTime]);

  return audio;
}
