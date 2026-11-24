export const LIMIT = 80;
export const EVENT_SPIN_VOICE = "event-spin-electric-warp-6s";

export const defaults = Object.freeze({
  ordinaryEvents: process.env.ORDINARY_EVENTS !== "0",
  epicEvents: process.env.EPIC_EVENTS !== "0",
  epicIntroMs: 6500,
  epicTieHoldMs: 850,
  epicFlipMs: 1950,
  numericFallback: process.env.NUMERIC_FALLBACK !== "0",
  votedMs: 5000,
  graceMs: 2000,
  reconnectMs: 8000,
  robotEntryMs: 220,
  titleMs: 420,
  wordMs: 145,
  specialMs: 8000,
  revealMs: 6200,
  completedTtl: 10 * 60_000,
  maxRooms: 2000,
});
