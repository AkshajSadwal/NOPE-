export function nextVoiceCue(cues, at, seen) {
  let next = null;
  for (const cue of cues) {
    const latest = cue.timeline ? Math.min(cue.startBy, cue.timeline.startedAt + cue.durationMs) : cue.startBy;
    if (seen.has(cue.id) || cue.at > at || latest <= at) continue;
    if (!next || cue.priority > next.priority || (cue.priority === next.priority && cue.id < next.id)) next = cue;
  }
  return next;
}
