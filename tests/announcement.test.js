import { readdirSync, readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import { loadCatalog, normalize } from "../backend/game/categories.js";
import { events } from "../backend/game/events.js";
import { announcementTimeline, eliminationTimeline } from "../backend/game/presentation.js";
import { defaults } from "../backend/game/settings.js";
import { loadVoices } from "../backend/server/voices.js";
import { startAnnouncementPlayer } from "../frontend/lib/announcement-player.js";

const voices = loadVoices(events);

it("maps every provided MP3, validates its duration and fits event text into the timeline", () => {
  expect(voices.unmatched).toEqual([]);
  expect(voices.missing).toEqual(["event-23", "event-24"]);
  for (const event of events) {
    const timeline = announcementTimeline(500, event, { ...defaults, voices });
    if ([23, 24].includes(event.id)) {
      expect(timeline.audio).toBeNull();
      expect(timeline.fullTextAt).toBeLessThan(timeline.endsAt);
      continue;
    }
    expect(timeline.audio.url).toBe("/voices/event-" + event.id + ".mp3");
    expect(timeline.audio.durationMs).toBeGreaterThan(0);
    expect(timeline.endsAt).toBe(500 + timeline.audio.durationMs + 2000);
    expect(timeline.fullTextAt).toBeLessThanOrEqual(timeline.endsAt - 2000);
  }
  // AIHOOD's supplied constant-rate stream is 61,056 bytes at 128 kbps.
  expect(voices.get("event-9").durationMs).toBe(3816);
});

it.each([
  [0, 0.1, 0], [1, 0.1, 1], [1, 0.9, 2], [2, 0.1, 3], [3, 0.9, 1], [20, 0.9, 1],
])("selects the correct elimination clip for %i players and random value %f", (count, roll, id) => {
  const audio = eliminationTimeline(100, count, voices, () => roll);
  expect(audio.url).toBe("/voices/elimination-" + id + ".mp3");
  expect(audio.endsAt).toBe(100 + audio.durationMs + 2000);
});

it("loads every category file, with strings and aliases indexing the same canonical entries", () => {
  vi.stubEnv("CATEGORY_CATALOG", "");
  try {
    const catalog = loadCatalog({ numericFallback: false });
    const categories = catalog.eligible({ min: 1, max: 80 }, new Set());
    const byId = new Map(categories.map((entry) => [entry.id, entry]));
    const folder = new URL("../backend/data/categories/", import.meta.url);
    for (const name of readdirSync(folder).filter((name) => name.endsWith(".json"))) {
      const source = JSON.parse(readFileSync(new URL(name, folder), "utf8").replace(/^\uFEFF/u, ""));
      for (const category of source.categories) {
        const loaded = byId.get(category.id);
        expect(loaded.count).toBe(category.answers.length);
        for (const answer of category.answers) {
          const { text, aliases = [] } = typeof answer === "string" ? { text: answer } : answer;
          const canonical = loaded.index.get(normalize(text));
          expect(canonical.text).toBe(text.trim());
          for (const alias of aliases) expect(loaded.index.get(normalize(alias))).toBe(canonical);
        }
      }
    }
  } finally { vi.unstubAllEnvs(); }
});

it("turns speaking on only during playback, handles autoplay rejection, and cleans up on interruption", async () => {
  const audio = new EventTarget();
  audio.readyState = 1;
  audio.play = vi.fn().mockRejectedValueOnce(new DOMException("Autoplay blocked", "NotAllowedError"))
    .mockResolvedValue(undefined);
  audio.pause = vi.fn(() => audio.dispatchEvent(new Event("pause")));
  audio.removeAttribute = vi.fn();
  audio.load = vi.fn();
  const states = [];
  const player = startAnnouncementPlayer(audio, {
    url: "/voices/event-9.mp3", durationMs: 3816, offset: () => 700,
    onState: (state) => states.push(state),
  });
  try {
    await Promise.resolve();
    expect(states).toEqual(["blocked"]);
    player.play();
    expect(audio.currentTime).toBe(0.7);
    for (const event of ["playing", "waiting", "playing", "pause", "playing", "ended", "pause"]) {
      audio.dispatchEvent(new Event(event));
    }
    expect(states).toEqual(["blocked", "playing", "waiting", "playing", "paused", "playing", "ended"]);
  } finally { player.dispose(); }
  audio.dispatchEvent(new Event("playing"));
  expect(states.at(-1)).toBe("ended");
  expect(audio.pause).toHaveBeenCalled();
});
