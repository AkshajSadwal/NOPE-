"use client";

import { useEffect, useRef, useState } from "react";
import { ANNOUNCEMENT_SEEK_THRESHOLD_MS, startAnnouncementPlayer } from "../lib/announcement-player";

export function useAnnouncementAudio(roundId, timeline, room, preloadUrl) {
  const element = useRef(null);
  const media = useRef(null);
  const [status, setStatus] = useState(null);
  const timing = useRef(null);
  const source = timeline?.url ?? preloadUrl;
  const url = source && room.socketUrl ? new URL(source, room.socketUrl).href : null;
  const startedAt = timeline?.startedAt;
  const endsAt = timeline?.endsAt;
  const durationMs = timeline?.durationMs;
  const key = url && startedAt != null ? roundId + ":" + startedAt + ":" + url : null;

  useEffect(() => {
    timing.current = { now: room.now, receivedAt: room.clientTime };
    media.current?.player.refreshDeadline();
  }, [room.now, room.clientTime]);

  useEffect(() => {
    if (!url) return;
    // Keep the same element and its buffered bytes when selection becomes the announcement.
    const audio = new Audio();
    audio.preload = "auto";
    audio.src = url;
    element.current = audio;
    return () => {
      element.current = null;
      audio.removeAttribute("src");
      audio.load();
    };
  }, [roundId, url]);

  useEffect(() => {
    if (!key) return;
    const offset = () => {
      const { now, receivedAt } = timing.current;
      return Math.max(0, now + performance.now() - receivedAt - startedAt);
    };
    // A late server snapshot can be a reconnect. Local buffering alone never triggers a seek.
    const catchUp = timing.current.now - startedAt > ANNOUNCEMENT_SEEK_THRESHOLD_MS;
    const player = startAnnouncementPlayer(element.current, { durationMs, endOffsetMs: endsAt - startedAt, offset, catchUp,
      onState: (state) => setStatus({ key, state }) });
    media.current = { key, player };
    return () => {
      media.current = null;
      player.dispose();
    };
  }, [key, startedAt, endsAt, durationMs]);

  const state = status?.key === key ? status.state : null;
  return {
    speaking: state === "playing",
    canResume: state === "blocked" || state === "paused",
    resume: () => { if (media.current?.key === key) media.current.player.play(); },
  };
}
