export const WHEEL_SEGMENTS = Object.freeze(["YES", "NO", "YES", "NO", "YES", "NO", "YES", "NO"]);

export function progress(now, start, end) {
  return Math.min(1, Math.max(0, (now - start) / (end - start)));
}

export function wheelAngle(spin, now) {
  const fraction = progress(now, spin.spinAt, spin.stoppedAt);
  const travel = 4 * 360 + (360 - spin.segment * 45) % 360;
  return travel * (fraction ** 3 * (10 + fraction * (-15 + 6 * fraction)));
}

export function wheelPopup(spin, now) {
  const opening = progress(now, spin.startedAt, spin.openedAt);
  const closing = progress(now, spin.closesAt, spin.endsAt);
  const easeOut = 1 - (1 - opening) ** 3;
  const easeInOut = closing * closing * (3 - 2 * closing);
  return {
    opacity: easeOut * (1 - easeInOut),
    scale: 0.91 + 0.09 * easeOut + 0.028 * Math.sin(opening * Math.PI) - 0.08 * easeInOut,
  };
}

export function visibleDescription(announcement, now) {
  if (now < announcement.descriptionAt) return "";
  if (now >= announcement.fullTextAt) return announcement.description;
  const count = 1 + Math.floor((now - announcement.descriptionAt) / announcement.wordMs);
  return (announcement.description.match(/\s*\S+\s*/gu) ?? []).slice(0, count).join("");
}
