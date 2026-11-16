"use client";

import dynamic from "next/dynamic";
import { Component, memo, useEffect, useRef, useState } from "react";
import { useReducedMotion } from "../hooks/use-presentation-clock";

export function RobotAvatar({ className = "" }) {
  return <span className={"robot-avatar " + className} aria-hidden="true">
    <i className="avatar-body"><i /><i /></i>
  </span>;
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

export const Robot = memo(function Robot({ mode = "idle", reduced, enteredAt, wordMs, className = "" }) {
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
      <RobotScene mode={mode} still={still} visible={visible} enteredAt={enteredAt} wordMs={wordMs}
        fallback={<RobotAvatar className="robot-fallback" />} />
    </SceneBoundary>
  </div>;
});
