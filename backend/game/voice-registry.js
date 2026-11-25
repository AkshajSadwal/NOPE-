import { EVENT_SPIN_VOICE } from "./settings.js";
import { events } from "../../shared/v2-rules.js";

const publicCues = {
  "match-start": 20, "round-start": 15, "category-vote-start": 30, "discussion-start": 25,
  "answers-locked": 35, blackout: 50, overtime: 55, "epic-mode": 60, "math-finale": 60,
  winner: 90, "no-winner": 90, "match-draw": 90,
};
const privateCues = {
  "quest-briefing": 10, "quest-success": 25, "quest-failed": 25, "survival-quest-failed": 56,
  "quest-target-left": 45, revived: 55, "answer-lock-confirmed": 30, "ten-seconds-left": 58,
  "second-chance": 65, "insufficient-points": 50, "point-loss": 24, "point-reward": 26,
  "ability-ai-shield": 40, "ability-intel": 40, "ability-point-vault": 40,
  "ability-quest-reroll": 40, "ability-safe-zone": 40, "ability-spy": 40,
  "math-correct": 64, "math-incorrect": 64,
};
const eliminations = ["Noone died", "when someone eliminated", "When a single player get eliminated", "Two player eliminated in same round"];
const cues = (table, audience) => Object.entries(table).map(([id, priority]) => ({ id, filename: id + ".mp3", audience, priority }));

export const voiceRegistry = new Map([
  ...events.map(({ id, title }) => ({ id: "event-" + id, filename: title + ".mp3", audience: "public", priority: 80 })),
  ...eliminations.map((title, index) => ({ id: "elimination-" + index, filename: title + ".mp3", audience: "public", priority: 75 })),
  ...cues(publicCues, "public"), ...cues(privateCues, "private"),
  { id: EVENT_SPIN_VOICE, filename: EVENT_SPIN_VOICE + ".mp3", audience: "effect", priority: 0 },
].map((definition) => [definition.id, Object.freeze(definition)]));

export function recordingName(filename) {
  const tagged = /^(.*\.mp3) \[(public|private)\]\.mp3$/iu.exec(filename);
  return tagged ? { filename: tagged[1], audience: tagged[2].toLowerCase() } : { filename, audience: null };
}

export const recordingKey = (name) => name.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
