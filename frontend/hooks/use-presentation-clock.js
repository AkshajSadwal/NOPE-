"use client";

import { useEffect, useState, useSyncExternalStore } from "react";

export function useServerTime(room, intervalMs, until) {
  const [pulse, setPulse] = useState(() => performance.now());
  useEffect(() => {
    let frame;
    let last = -Infinity;
    const localEnd = room.clientTime + (until - room.now);
    const tick = (now) => {
      if (now - last >= intervalMs || now >= localEnd) {
        setPulse(now);
        last = now;
      }
      if (now < localEnd) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [room.clientTime, room.now, intervalMs, until]);
  return room.now + Math.max(0, pulse - room.clientTime);
}

const query = "(prefers-reduced-motion: reduce)";

function watch(callback) {
  const preference = window.matchMedia(query);
  preference.addEventListener("change", callback);
  return () => preference.removeEventListener("change", callback);
}

export function useReducedMotion(setting) {
  const preference = useSyncExternalStore(watch, () => window.matchMedia(query).matches, () => false);
  return setting || preference;
}
