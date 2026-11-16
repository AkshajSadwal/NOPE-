"use client";

import { useEffect, useRef, useState } from "react";
import { startAnnouncementPlayer } from "../lib/announcement-player";

export function useAnnouncementAudio(key, timeline, room) {
  const media = useRef(null);
  const [status, setStatus] = useState(null);
  const timing = useRef(null);
  const url = timeline && room.socketUrl ? new URL(timeline.url, room.socketUrl).href : null;
  const startedAt = timeline?.startedAt;
  const durationMs = timeline?.durationMs;

  useEffect(() => {
    timing.current = { now: room.now, receivedAt: room.clientTime };
  }, [room.now, room.clientTime]);

  useEffect(() => {
    if (!key || !url) return;
    const offset = () => {
      const { now, receivedAt } = timing.current;
      return Math.max(0, now + performance.now() - receivedAt - startedAt);
    };
    const player = startAnnouncementPlayer(new Audio(), { url, durationMs, offset,
      onState: (state) => setStatus({ key, state }) });
    media.current = { key, play: player.play };
    return () => {
      media.current = null;
      player.dispose();
    };
  }, [key, url, startedAt, durationMs]);

  const state = status?.key === key ? status.state : null;
  return {
    speaking: state === "playing",
    canResume: state === "blocked" || state === "paused",
    resume: () => { if (media.current?.key === key) media.current.play(); },
  };
}
