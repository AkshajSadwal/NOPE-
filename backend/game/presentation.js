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
  const words = event.description.match(/\S+/gu)?.length ?? 0;
  const titleAt = startedAt + settings.robotEntryMs;
  const titleFinishedAt = titleAt + settings.titleMs;
  const descriptionAt = titleFinishedAt + 1000;
  const fullTextAt = descriptionAt + Math.max(0, words - 1) * settings.wordMs;
  const readingMs = words <= 19 ? 3000 : words <= 34 ? 4000 : 5000;
  return {
    startedAt,
    titleAt,
    titleFinishedAt,
    descriptionAt,
    fullTextAt,
    endsAt: fullTextAt + readingMs,
    readingMs,
    wordMs: settings.wordMs,
    title: event.title,
    description: event.description,
  };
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
