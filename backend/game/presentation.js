import { EVENT_SPIN_VOICE } from "./settings.js";
import { eventSpin } from "../../shared/event-spin.js";
import dialogue from "./voice-dialogue.json" with { type: "json" };

export function selectionTimeline(startedAt, candidates, selectedId, seed, settings) {
  const accelerateAt = startedAt + eventSpin.materializedAt;
  const searchAt = startedAt + eventSpin.riseAt;
  const lockAt = startedAt + eventSpin.peakAt;
  const revealAt = startedAt + eventSpin.impactAt;
  const endsAt = startedAt + eventSpin.durationMs;
  const spin = settings.voices?.get(EVENT_SPIN_VOICE);
  return {
    startedAt, accelerateAt, searchAt, lockAt, revealAt, endsAt,
    audio: spin ? { url: spin.url, durationMs: eventSpin.durationMs, startedAt, endsAt } : null,
    candidates, selectedId, seed,
    announcementAudio: voiceTimeline(endsAt, settings.voices?.get("event-" + selectedId)),
  };
}

export function announcementTimeline(startedAt, event, settings) {
  const voice = settings.voices?.get("event-" + event.id);
  const audio = voiceTimeline(startedAt, voice);
  const captions = audio ? dialogue[event.id] ?? null : null;
  const words = event.description.match(/\S+/gu)?.length ?? 0;
  const titleAt = startedAt + settings.robotEntryMs;
  const titleFinishedAt = titleAt + settings.titleMs;
  const descriptionAt = audio ? Math.min(titleFinishedAt + 1000, startedAt + voice.durationMs / 2) : titleFinishedAt + 1000;
  const wordMs = audio ? Math.min(settings.wordMs, (startedAt + voice.durationMs - descriptionAt) / Math.max(1, words - 1)) : settings.wordMs;
  const fullTextAt = descriptionAt + Math.max(0, words - 1) * wordMs;
  const readingMs = audio ? audio.endsAt - fullTextAt : words <= 19 ? 3000 : words <= 34 ? 4000 : 5000;
  return {
    startedAt,
    titleAt,
    titleFinishedAt,
    descriptionAt,
    fullTextAt,
    endsAt: fullTextAt + readingMs,
    readingMs,
    wordMs,
    audio,
    captions,
    title: event.title,
    description: event.description,
  };
}

function voiceTimeline(startedAt, voice) {
  return voice ? { ...voice, startedAt, endsAt: startedAt + voice.durationMs + 2000 } : null;
}

export function eliminationTimeline(startedAt, count, voices, random) {
  const index = count === 0 ? 0 : count === 1 ? 1 + Math.floor(random() * 2) : count === 2 ? 3 : 1;
  const name = "elimination-" + index;
  const timeline = voiceTimeline(startedAt, voices?.get(name));
  return timeline && { ...timeline, name };
}
