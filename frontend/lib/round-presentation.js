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

const selectedBrake = (timeline) => 2.05 + timeline.seed / 2 ** 32 * 0.55;

export function orbitalCards(timeline) {
  const { candidates, seed, selectedId, accelerateAt, searchAt, lockAt, revealAt } = timeline;
  const counts = layers.map((_, ring) => candidates.filter((_, index) => index % layers.length === ring).length);
  const cards = candidates.map((id, index) => {
    const ring = index % layers.length;
    const layer = layers[ring];
    return { id, ring, ...layer, angle: layer.offset + seed / 2 ** 32 * turn + Math.floor(index / layers.length) / counts[ring] * turn };
  });
  const chosen = cards.find(({ id }) => id === selectedId);
  if (chosen) {
    const seconds = ((searchAt - accelerateAt) / 2 + lockAt - searchAt + (revealAt - lockAt) / selectedBrake(timeline)) / 1000;
    const alignment = -(chosen.angle + seconds * chosen.speed) % turn;
    for (const card of cards) if (card.ring === chosen.ring) card.angle += alignment;
  }
  return cards;
}

export function orbitalAngle(card, selected, timeline, now) {
  const { accelerateAt, searchAt, lockAt, revealAt } = timeline;
  const burst = (searchAt - accelerateAt) / 1000;
  const accelerating = progress(now, accelerateAt, searchAt);
  const orbit = burst * accelerating ** 3 * (1 - accelerating / 2) + Math.max(0, Math.min(now, lockAt) - searchAt) / 1000;
  const angle = card.angle + orbit * card.speed;
  if (now < lockAt) return angle;
  const p = progress(now, lockAt, revealAt);
  const momentum = card.speed * (revealAt - lockAt) / 1000;
  const braking = card.ring === selected.ring ? selectedBrake(timeline) : 2.7 + card.ring * 0.35;
  return angle + momentum * (1 - (1 - p) ** braking) / braking;
}

export function visibleDescription(announcement, now) {
  if (now < announcement.descriptionAt) return "";
  if (now >= announcement.fullTextAt) return announcement.description;
  const count = 1 + Math.floor((now - announcement.descriptionAt) / announcement.wordMs);
  return (announcement.description.match(/\s*\S+\s*/gu) ?? []).slice(0, count).join("");
}
