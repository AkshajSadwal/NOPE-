"use client";

import dynamic from "next/dynamic";
import { Component, memo, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useReducedMotion } from "../hooks/use-presentation-clock";
import { getMascotPortrait, getServerPortrait, subscribePortrait } from "../lib/mascot-portrait";

export function RobotAvatar({ className = "", mode = "idle" }) {
  const portrait = useSyncExternalStore(subscribePortrait, getMascotPortrait, getServerPortrait);
  // Local data URL captured once from WebGL; no image network request or optimizer needed.
  /* eslint-disable @next/next/no-img-element */
  return <span className={"robot-avatar " + className} data-expression={mode} aria-hidden="true">
    {portrait ? <img src={portrait} alt="" className="mascot-portrait" /> : <i className="avatar-body"><i /><i /></i>}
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

export const Robot = memo(function Robot({ mode = "idle", reduced, enteredAt, wordMs, cue, className = "" }) {
  const still = useReducedMotion(reduced);
  const root = useRef(null);
  const [visible, setVisible] = useState(true);
  useEffect(() => {
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting));
    observer.observe(root.current);
    return () => observer.disconnect();
  }, []);
  return <div ref={root} className={"robot-stage " + className} data-robot-mode={mode} aria-hidden="true">
    <span className="robot-shadow" />
    <SceneBoundary>
      <RobotScene mode={mode} still={still} visible={visible} enteredAt={enteredAt} wordMs={wordMs} cue={cue}
        fallback={<RobotAvatar mode={mode} className="robot-fallback" />} />
    </SceneBoundary>
  </div>;
});
