import { readdirSync, readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import { loadCatalog, normalize } from "../backend/game/categories.js";
import { events } from "../shared/v2-rules.js";
import { announcementTimeline, eliminationTimeline, selectionTimeline } from "../backend/game/presentation.js";
import { defaults } from "../backend/game/settings.js";
import { loadVoices } from "../backend/server/voices.js";
import { startAnnouncementPlayer } from "../frontend/lib/announcement-player.js";

const voices = loadVoices(events);

function fakeAudio(readyState = 1) {
  const audio = new EventTarget();
  audio.readyState = readyState;
  audio.currentTime = 0;
  audio.play = vi.fn().mockResolvedValue(undefined);
  audio.pause = vi.fn(() => audio.dispatchEvent(new Event("pause")));
  return audio;
}

it("lets a delayed announcement start from the first word and finish naturally in the buffer", () => {
  vi.useFakeTimers();
  const audio = fakeAudio(0);
  const startedAt = Date.now();
  const onState = vi.fn();
  const player = startAnnouncementPlayer(audio, { durationMs: 3800, endOffsetMs: 5800,
    offset: () => Date.now() - startedAt, onState });
  try {
    vi.advanceTimersByTime(850);
    audio.readyState = 1;
    audio.dispatchEvent(new Event("loadedmetadata"));
    expect(audio.currentTime).toBe(0);
    audio.dispatchEvent(new Event("playing"));
    vi.advanceTimersByTime(2100);
    audio.dispatchEvent(new Event("waiting"));
    vi.advanceTimersByTime(600);
    audio.dispatchEvent(new Event("playing"));
    vi.advanceTimersByTime(1100);
    expect(audio.pause).not.toHaveBeenCalled();
    expect(onState).not.toHaveBeenCalledWith("ended");
    audio.dispatchEvent(new Event("ended"));
    expect(onState).toHaveBeenLastCalledWith("ended");
    vi.advanceTimersByTime(1150);
    expect(audio.pause).not.toHaveBeenCalled();
  } finally {
    player.dispose();
    vi.useRealTimers();
  }
});

it("cuts off a stalled stream only at the authoritative presentation deadline", () => {
  vi.useFakeTimers();
  const audio = fakeAudio();
  const startedAt = Date.now();
  const onState = vi.fn();
  const player = startAnnouncementPlayer(audio, { durationMs: 3800, endOffsetMs: 5800,
    offset: () => Date.now() - startedAt, onState });
  try {
    audio.dispatchEvent(new Event("playing"));
    audio.dispatchEvent(new Event("waiting"));
    vi.advanceTimersByTime(5799);
    expect(audio.pause).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(audio.pause).toHaveBeenCalledOnce();
    expect(onState).toHaveBeenLastCalledWith("ended");
    player.play();
    expect(audio.play).toHaveBeenCalledOnce();
  } finally {
    player.dispose();
    vi.useRealTimers();
  }
});

it("seeks a reconnect once, preserves the media position after buffering or pausing, and updates the cutoff", () => {
  vi.useFakeTimers();
  const audio = fakeAudio(0);
  let serverOffset = 750;
  const startedAt = Date.now();
  const onState = vi.fn();
  const player = startAnnouncementPlayer(audio, { durationMs: 3800, endOffsetMs: 5800, catchUp: true,
    offset: () => serverOffset + Date.now() - startedAt, onState });
  try {
    vi.advanceTimersByTime(450);
    audio.readyState = 1;
    audio.dispatchEvent(new Event("loadedmetadata"));
    expect(audio.currentTime).toBe(1.2);
    audio.dispatchEvent(new Event("playing"));
    audio.dispatchEvent(new Event("waiting"));
    audio.currentTime = 1.5;
    audio.dispatchEvent(new Event("pause"));
    serverOffset = 4900;
    player.refreshDeadline();
    player.play();
    expect(audio.currentTime).toBe(1.5);
    vi.advanceTimersByTime(449);
    expect(audio.pause).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(audio.pause).toHaveBeenCalledOnce();
    expect(onState).toHaveBeenLastCalledWith("ended");
  } finally {
    player.dispose();
    vi.useRealTimers();
  }
});

it("does not start a reconnect after the scheduled voice has elapsed", () => {
  const audio = fakeAudio();
  const onState = vi.fn();
  const player = startAnnouncementPlayer(audio, { durationMs: 3800, endOffsetMs: 5800, catchUp: true, offset: () => 4200, onState });
  expect(audio.play).not.toHaveBeenCalled();
  expect(onState).toHaveBeenCalledExactlyOnceWith("ended");
  player.dispose();
});

it("catches a cold spin up on canplay and stops at the shared handoff", () => {
  vi.useFakeTimers();
  const audio = fakeAudio(0);
  const startedAt = Date.now();
  const player = startAnnouncementPlayer(audio, { durationMs: 6000, endOffsetMs: 6000,
    offset: () => Date.now() - startedAt, catchUp: true, scheduled: true, onState() {} });
  try {
    vi.advanceTimersByTime(525);
    audio.readyState = 1;
    audio.dispatchEvent(new Event("loadedmetadata"));
    expect(audio.currentTime).toBe(0);
    audio.readyState = 3;
    audio.dispatchEvent(new Event("canplay"));
    expect(audio.currentTime).toBe(0.525);
    vi.advanceTimersByTime(422);
    audio.dispatchEvent(new Event("canplay"));
    expect(audio.currentTime).toBe(0.525);
    vi.advanceTimersByTime(5053);
    expect(audio.pause).toHaveBeenCalledOnce();
  } finally {
    player.dispose();
    vi.useRealTimers();
  }
});

it("keeps a preloaded spin at zero and realigns it once after a stall", () => {
  vi.useFakeTimers();
  const audio = fakeAudio(4);
  const startedAt = Date.now();
  const player = startAnnouncementPlayer(audio, { durationMs: 6000, endOffsetMs: 6000,
    offset: () => Date.now() - startedAt, scheduled: true, onState() {} });
  try {
    expect(audio.currentTime).toBe(0);
    audio.dispatchEvent(new Event("playing"));
    vi.advanceTimersByTime(260);
    audio.currentTime = 0.18;
    audio.dispatchEvent(new Event("timeupdate"));
    expect(audio.currentTime).toBe(0.26);
    vi.advanceTimersByTime(1140);
    audio.currentTime = 1.4;
    audio.dispatchEvent(new Event("waiting"));
    vi.advanceTimersByTime(330);
    audio.dispatchEvent(new Event("canplay"));
    expect(audio.currentTime).toBe(1.73);
    audio.seeking = true;
    audio.dispatchEvent(new Event("waiting"));
    vi.advanceTimersByTime(85);
    audio.dispatchEvent(new Event("canplay"));
    expect(audio.currentTime).toBe(1.73);
    expect(audio.play).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(4185);
    expect(audio.pause).toHaveBeenCalledOnce();
  } finally {
    player.dispose();
    vi.useRealTimers();
  }
});

it("starts the preloaded voice at the shared deadline, cutting off the spin first", () => {
  vi.useFakeTimers();
  const startedAt = Date.now();
  const spin = fakeAudio(4);
  const voice = fakeAudio(4);
  const calls = [];
  spin.pause.mockImplementation(() => calls.push("spin stopped"));
  voice.play.mockImplementation(async () => { calls.push("voice started"); });
  const elapsed = () => Date.now() - startedAt;
  const announcement = startAnnouncementPlayer(voice, { durationMs: 3800, endOffsetMs: 5800,
    offset: () => elapsed() - 6000, beforeStart: () => selection.stop(), onState() {} });
  const selection = startAnnouncementPlayer(spin, { durationMs: 6000, endOffsetMs: 6000,
    offset: elapsed, scheduled: true, onState() {} });
  try {
    vi.advanceTimersByTime(5999);
    expect(calls).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(calls).toEqual(["spin stopped", "voice started"]);
    announcement.refreshDeadline();
    expect(voice.play).toHaveBeenCalledOnce();
  } finally {
    selection.dispose();
    announcement.dispose();
    vi.useRealTimers();
  }
});

it("drops a pending autoplay rejection and cutoff when leaving the announcement", async () => {
  vi.useFakeTimers();
  try {
    const audio = fakeAudio();
    const { promise, reject } = Promise.withResolvers();
    audio.play.mockReturnValue(promise);
    const onState = vi.fn();
    const player = startAnnouncementPlayer(audio, { durationMs: 3800, endOffsetMs: 5800, offset: () => 0, onState });
    player.dispose();
    reject(new DOMException("Autoplay blocked", "NotAllowedError"));
    await promise.catch(() => {});
    vi.advanceTimersByTime(5800);
    expect(audio.pause).toHaveBeenCalledOnce();
    expect(onState).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  } finally { vi.useRealTimers(); }
});

it("maps every provided MP3, validates its duration and fits event text into the timeline", () => {
  expect(voices.unmatched).toEqual([]);
  expect(voices.missing).toEqual([23, 24, 25, 26, 28, 30, 33, 34, 37].map((id) => "event-" + id));
  for (const event of events) {
    const timeline = announcementTimeline(500, event, { ...defaults, voices });
    const selection = selectionTimeline(0, [event.id], event.id, 0, { ...defaults, voices });
    expect(selection.announcementAudio).toEqual(announcementTimeline(selection.endsAt, event, { ...defaults, voices }).audio);
    if (voices.missing.includes("event-" + event.id)) {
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
  const audio = fakeAudio();
  audio.play.mockRejectedValueOnce(new DOMException("Autoplay blocked", "NotAllowedError"));
  const states = [];
  const player = startAnnouncementPlayer(audio, {
    durationMs: 3816, endOffsetMs: 5816, offset: () => 700,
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
