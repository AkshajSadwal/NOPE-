export const ANNOUNCEMENT_SEEK_THRESHOLD_MS = 400;

export function startAnnouncementPlayer(audio, { durationMs, endOffsetMs, offset, catchUp = false, scheduled = false, onState }) {
  let disposed = false;
  let ended = false;
  let started = false;
  let seek = catchUp;
  let attempt = 0;
  let deadline;
  const update = (state) => { if (!disposed && !ended) onState(state); };
  const finish = () => {
    if (disposed || ended) return;
    ended = true;
    clearTimeout(deadline);
    onState("ended");
  };
  const stop = () => {
    finish();
    audio.pause();
  };
  const refreshDeadline = () => {
    if (disposed || ended) return;
    clearTimeout(deadline);
    const remaining = endOffsetMs - offset();
    if (remaining <= 0) stop();
    else deadline = setTimeout(refreshDeadline, Math.ceil(remaining));
  };
  const sync = () => {
    if (disposed || ended || !seek || audio.readyState < (scheduled ? 3 : 1)) return;
    seek = false;
    const elapsed = offset();
    if (elapsed >= durationMs) stop();
    else if (elapsed > (scheduled ? 32 : ANNOUNCEMENT_SEEK_THRESHOLD_MS)) audio.currentTime = elapsed / 1000;
  };
  const start = () => {
    if (disposed || ended) return;
    refreshDeadline();
    if (ended) return;
    if (seek && offset() >= durationMs) return stop();
    sync();
    if (ended) return;
    const current = ++attempt;
    audio.play().catch((error) => {
      if (current !== attempt) return;
      if (error.name === "NotAllowedError") update("blocked");
      else if (error.name !== "AbortError") finish();
    });
  };
  const handlers = {
    [scheduled ? "canplay" : "loadedmetadata"]: sync,
    playing: () => { started = true; update("playing"); },
    waiting: () => update("waiting"),
    pause: () => update("paused"),
    ended: finish,
    error: finish,
  };
  for (const [name, handler] of Object.entries(handlers)) audio.addEventListener(name, handler);
  start();
  return {
    refreshDeadline,
    play() {
      if (!started) seek = true;
      start();
    },
    dispose() {
      disposed = true;
      clearTimeout(deadline);
      for (const [name, handler] of Object.entries(handlers)) audio.removeEventListener(name, handler);
      audio.pause();
    },
  };
}
