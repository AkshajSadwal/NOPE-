"use client";

import dynamic from "next/dynamic";
import { Component, memo, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useReducedMotion } from "../hooks/use-presentation-clock";
import { CHARACTER_STATES } from "../lib/mascot-controller";
import { getMascotPortrait, getServerPortrait, subscribePortrait } from "../lib/mascot-portrait";

export function RobotAvatar({ className = "", mode = "idle" }) {
  const portrait = useSyncExternalStore(subscribePortrait, getMascotPortrait, getServerPortrait);
  // Local data URL captured once from WebGL; no image network request or optimizer needed.
  /* eslint-disable @next/next/no-img-element */
  return <span className={"robot-avatar " + className} data-expression={mode} aria-hidden="true">
    {portrait && <img src={portrait} alt="" className="mascot-portrait" />}
    <i className="avatar-body" data-has-portrait={Boolean(portrait)}><i /><i /></i>
  </span>;
  /* eslint-enable @next/next/no-img-element */
}

const RobotScene = dynamic(() => import("./robot-scene"), {
  ssr: false,
  loading: () => <RobotAvatar className="robot-fallback" />,
});

class SceneBoundary extends Component {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() { return this.state.failed ? <RobotAvatar className="robot-fallback" /> : this.props.children; }
}

export const Robot = memo(function Robot({ mode = "idle", reduced, enteredAt, wordMs, cue, className = "", theme = "standard" }) {
  const still = useReducedMotion(reduced);
  const root = useRef(null);
  const [visible, setVisible] = useState(true);
  useEffect(() => {
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting));
    observer.observe(root.current);
    return () => observer.disconnect();
  }, []);
  return <span ref={root} className={"robot-stage " + className} data-robot-mode={mode} data-robot-theme={theme} aria-hidden="true">
    <span className="robot-shadow" />
    <SceneBoundary>
      <RobotScene mode={mode} still={still} visible={visible} enteredAt={enteredAt} wordMs={wordMs} cue={cue} theme={theme}
        fallback={<RobotAvatar mode={mode} className="robot-fallback" />} />
    </SceneBoundary>
  </span>;
});

export function Fu({ className, reduced, cue }) {
  const still = useReducedMotion(reduced);
  const button = useRef(null);
  const [reaction, setReaction] = useState(null);
  useEffect(() => {
    if (still) return;
    function flutter() {
      if (document.hidden || !button.current?.getClientRects().length) return;
      const startedAt = performance.now();
      setReaction((current) => current ?? { mode: "BUTTERFLY", startedAt });
    }
    const first = setTimeout(flutter, 5200);
    const repeat = setInterval(flutter, 24_000);
    return () => { clearTimeout(first); clearInterval(repeat); };
  }, [still]);
  useEffect(() => {
    if (!reaction) return;
    const endsAt = reaction.startedAt + CHARACTER_STATES[reaction.mode].duration;
    const timer = setTimeout(() => setReaction((current) => current === reaction ? null : current), Math.max(0, endsAt - performance.now()));
    return () => clearTimeout(timer);
  }, [reaction]);

  const mode = still && reaction?.mode === "BUTTERFLY" ? "idle" : reaction?.mode ?? "idle";
  return <button ref={button} type="button" aria-label="Pet Fu" title="Pet Fu" className={"fu-button " + className}
    onClick={() => setReaction({ mode: "PETTING", startedAt: performance.now() })}>
    <Robot mode={mode} enteredAt={reaction?.startedAt} reduced={still} cue={cue} />
    {mode === "BUTTERFLY" && <span aria-hidden="true" className="fu-butterfly-flight"
      style={{ animationDuration: `${CHARACTER_STATES.BUTTERFLY.duration}ms` }}>
      <span className="fu-butterfly"><i /><i /></span>
    </span>}
    {mode === "PETTING" && !still && <span className="fu-heart" aria-hidden="true">♥</span>}
  </button>;
}
