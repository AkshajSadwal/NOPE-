export function progress(now, start, end) {
  if (end === start) return Number(now >= end);
  return Math.min(1, Math.max(0, (now - start) / (end - start)));
}

const turn = 2 * Math.PI;
const layers = [
  { radius: 2.30, height: 0.22, speed: -3.7, offset: 0.2 },
  { radius: 3.22, height: 0, speed: 2.85, offset: 0.78 },
  { radius: 4.18, height: -0.24, speed: -2.1, offset: 1.43 },
];

// Speed follows the opening swell, the rising whine, then the drop before the impact.
const orbitSpeeds = [0.10, 0.23, 0.50, 1, 0];

export function orbitMotion(timeline, now) {
  const { startedAt, accelerateAt, searchAt, lockAt, revealAt } = timeline;
  const times = [startedAt, accelerateAt, searchAt, lockAt, revealAt];
  let travel = 0;
  for (let i = 1; i < times.length; i++) {
    const from = orbitSpeeds[i - 1], rise = orbitSpeeds[i] - from;
    const p = progress(now, times[i - 1], times[i]);
    // Integrate smoothstep over the segment so velocity stays continuous at every cue.
    travel += (times[i] - times[i - 1]) / 1000 * (from * p + rise * p ** 3 * (1 - p / 2));
    if (p < 1) return { travel, speed: from + rise * p * p * (3 - 2 * p) };
  }
  return { travel, speed: 0 };
}

export function orbitalCards(timeline) {
  const { candidates, seed, selectedId, revealAt } = timeline;
  const counts = layers.map((_, ring) => candidates.filter((_, index) => index % layers.length === ring).length);
  const cards = candidates.map((id, index) => {
    const ring = index % layers.length;
    const layer = layers[ring];
    return { id, ring, ...layer, angle: layer.offset + seed / 2 ** 32 * turn + Math.floor(index / layers.length) / counts[ring] * turn };
  });
  const chosen = cards.find(({ id }) => id === selectedId);
  if (chosen) {
    const { travel } = orbitMotion(timeline, revealAt);
    const alignment = -(chosen.angle + travel * chosen.speed) % turn;
    for (const card of cards) if (card.ring === chosen.ring) card.angle += alignment;
  }
  return cards;
}

export function visibleDescription(announcement, now) {
  if (now < announcement.descriptionAt) return "";
  if (now >= announcement.fullTextAt) return announcement.description;
  const count = 1 + Math.floor((now - announcement.descriptionAt) / announcement.wordMs);
  return (announcement.description.match(/\s*\S+\s*/gu) ?? []).slice(0, count).join("");
}

export function announcementCopy(timeline, now, position, mediaState, still) {
  const { captions, description } = timeline;
  const full = captions?.map(([, text]) => text).join(" ") ?? description;
  if (still || ["ended", "blocked", "paused"].includes(mediaState)) return { full, visible: full };
  const visible = captions ? captions.filter(([at]) => at <= position).map(([, text]) => text).join(" ")
    : visibleDescription(timeline, now);
  return { full, visible };
}
