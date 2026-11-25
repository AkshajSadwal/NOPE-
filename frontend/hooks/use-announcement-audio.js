"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ANNOUNCEMENT_SEEK_THRESHOLD_MS, startAnnouncementPlayer } from "../lib/announcement-player";

export function useAnnouncementAudio(scopeId, timeline, room, preloadUrl, { muted = false, scheduled = false, beforeStart, analysis } = {}) {
  const element = useRef(null);
  const media = useRef(null);
  const [status, setStatus] = useState(null);
  const timing = useRef(null);
  const { now, clientTime, presentationTime, socketUrl } = room ?? {};
  const receivedAt = scheduled || beforeStart || analysis ? presentationTime ?? clientTime : clientTime;
  const source = timeline?.url ?? preloadUrl;
  const url = source && socketUrl ? new URL(source, socketUrl).href : null;
  const startedAt = timeline?.startedAt;
  const endsAt = timeline?.endsAt;
  const durationMs = timeline?.durationMs;
  const key = url && startedAt != null ? scopeId + ":" + startedAt + ":" + url : null;

  useEffect(() => {
    timing.current = { now, receivedAt };
    media.current?.player.refreshDeadline();
  }, [now, receivedAt]);

  useEffect(() => {
    if (!url) return;
    // Keep the same element and its buffered bytes when selection becomes the announcement.
    const audio = new Audio();
    audio.preload = "auto";
    if (analysis) audio.crossOrigin = "anonymous";
    audio.src = url;
    element.current = audio;
    return () => {
      element.current = null;
      audio.removeAttribute("src");
      audio.load();
    };
  }, [scopeId, url, analysis]);

  useEffect(() => {
    if (element.current) element.current.muted = muted;
  }, [muted, scopeId, url]);

  useEffect(() => {
    if (!key) return;
    const offset = () => {
      const { now, receivedAt } = timing.current;
      return now + performance.now() - receivedAt - startedAt;
    };
    // Voice lines reserve a buffer. Only the spin must keep its media position aligned throughout.
    const audio = element.current;
    if (scheduled && audio.currentTime > 0) audio.currentTime = 0;
    const catchUp = timing.current.now - startedAt > ANNOUNCEMENT_SEEK_THRESHOLD_MS;
    const player = startAnnouncementPlayer(audio, { durationMs, endOffsetMs: endsAt - startedAt, offset, catchUp, scheduled, beforeStart,
      onState: (state) => {
        analysis?.track(audio, state === "playing");
        setStatus({ key, state });
      } });
    media.current = { key, player };
    return () => {
      media.current = null;
      player.dispose();
      analysis?.track(audio, false);
    };
  }, [key, startedAt, endsAt, durationMs, scheduled, beforeStart, analysis]);

  const stop = useCallback(() => media.current?.player.stop(), []);
  const position = useCallback(() => element.current?.currentTime * 1000 || 0, []);
  const state = status?.key === key ? status.state : null;
  return {
    state,
    speaking: state === "playing" && !muted,
    position,
    canResume: !muted && (state === "blocked" || state === "paused"),
    resume: () => {
      if (media.current?.key !== key) return;
      analysis?.activate();
      media.current.player.play();
    },
    stop,
  };
}
