export function epicCoinPose(now, { flipAt, landsAt }, winner, reduced) {
  if (reduced || (!winner && now <= flipAt)) return { face: winner ?? "A / B" };
  if (winner) return { angle: winner === "A" ? 0 : 180, height: 0 };
  const progress = Math.min(1, (now - flipAt) / (landsAt - flipAt));
  // Stop edge-on if the result packet has yet to arrive.
  return { angle: progress * 1530, height: Math.sin(progress * Math.PI) * 36 };
}
