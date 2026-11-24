"use client";

import { useEffect, useState } from "react";

export function useTime(room, deadline) {
  const [pulse, setPulse] = useState(() => typeof performance !== "undefined" ? performance.now() : 0);
  useEffect(() => {
    if (deadline == null) return;
    const end = room.clientTime + deadline - room.now;
    let interval;
    function tick() {
      const now = performance.now();
      setPulse(now);
      if (now < end && !document.hidden) interval = setTimeout(tick, Math.min(90, end - now));
    }
    function refresh() {
      clearTimeout(interval);
      if (!document.hidden) interval = setTimeout(tick, 0);
    }
    refresh();
    document.addEventListener("visibilitychange", refresh);
    return () => { clearTimeout(interval); document.removeEventListener("visibilitychange", refresh); };
  }, [deadline, room.clientTime, room.now]);
  return deadline == null ? null : Math.max(0, deadline - room.now - Math.max(0, pulse - room.clientTime));
}

export function Timer({ room, deadline, start, caption = "Time remaining" }) {
  const remaining = useTime(room, deadline);
  if (remaining == null) return null;
  return <div className={"clock " + (remaining <= 3000 ? "urgent" : "")} aria-label={caption}>
    <span>{caption}</span><strong>{String(Math.ceil(remaining / 1000)).padStart(2, "0")}<small>s</small></strong>
    {start != null && <div className="meter"><i style={{ width: Math.min(100, remaining / Math.max(1, deadline - start) * 100) + "%" }} /></div>}
  </div>;
}
