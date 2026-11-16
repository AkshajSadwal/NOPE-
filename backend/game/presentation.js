export function spinTimeline(startedAt, selectedEvent, slot, settings) {
  const openedAt = startedAt + settings.wheelOpenMs;
  const spinAt = openedAt + settings.wheelAnticipationMs;
  const stoppedAt = spinAt + settings.spinMs;
  const closesAt = stoppedAt + settings.wheelResultMs;
  return {
    startedAt,
    openedAt,
    spinAt,
    stoppedAt,
    closesAt,
    endsAt: closesAt + settings.wheelCloseMs,
    outcome: selectedEvent ? "YES" : "NO",
    segment: slot * 2 + Number(!selectedEvent),
  };
}

export function announcementTimeline(startedAt, event, settings) {
  const voice = settings.voices?.get("event-" + event.id);
  const audio = voiceTimeline(startedAt, voice);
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
    title: event.title,
    description: event.description,
  };
}

function voiceTimeline(startedAt, voice) {
  return voice ? { ...voice, startedAt, endsAt: startedAt + voice.durationMs + 2000 } : null;
}

export function eliminationTimeline(startedAt, count, voices, random) {
  const index = count === 0 ? 0 : count === 1 ? 1 + Math.floor(random() * 2) : count === 2 ? 3 : 1;
  return voiceTimeline(startedAt, voices?.get("elimination-" + index));
}

export function competitorStatus(round, { preparing, accepting, revealed }) {
  const eventId = preparing ? null : round.event?.id;
  return Array.from({ length: eventId === 9 ? 2 : 1 }, (_, index) => {
    if (eventId === 13) return { status: "absent" };
    if (revealed) {
      const answer = round.ai[index];
      if (!answer) return { status: "no-copy" };
      const matched = round.rows.some((row) => row.answer === answer);
      return { status: eventId === 15 ? "copied" : "revealed", reaction: matched ? "success" : "setback" };
    }
    if (!accepting) return { status: preparing ? "waiting" : "thinking" };
    return { status: eventId === 15 ? "copying" : "submitted" };
  });
}
