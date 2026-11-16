export const LIMIT = 80;

export const defaults = Object.freeze({
  ordinaryEvents: process.env.ORDINARY_EVENTS !== "0",
  epicEvents: process.env.EPIC_EVENTS === "1",
  brutalCount: process.env.BRUTAL_COUNT === "max" ? "max" : "players",
  numericFallback: process.env.NUMERIC_FALLBACK !== "0",
  votedMs: 5000,
  graceMs: 2000,
  reconnectMs: 8000,
  introMs: 2500,
  specialMs: 8000,
  revealMs: 6200,
  normalMs: 20000,
  brutalMs: 12000,
  completedTtl: 10 * 60_000,
  maxRooms: 2000,
});
