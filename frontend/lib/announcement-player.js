export const ANNOUNCEMENT_SEEK_THRESHOLD_MS = 400;
const SPIN_SEEK_THRESHOLD_MS = 45;

export function startAnnouncementPlayer(audio, { durationMs, endOffsetMs, offset, catchUp = false, scheduled = false, beforeStart, onState }) {
  let disposed = false;
  let ended = false;
  let started = false;
  let seek = catchUp || scheduled;
  let checkStartup = scheduled;
  let attempt = 0;
  let launch;
  let deadline;
  const update = (state) => { if (!disposed && !ended) onState(state); };
  const finish = () => {
    if (disposed || ended) return;
    ended = true;
    clearTimeout(launch);
    clearTimeout(deadline);
    onState("ended");
  };
  const stop = () => {
    if (disposed || ended) return;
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
    else if (scheduled
      ? Math.abs(elapsed - audio.currentTime * 1000) > SPIN_SEEK_THRESHOLD_MS
      : elapsed > ANNOUNCEMENT_SEEK_THRESHOLD_MS) {
      audio.currentTime = elapsed / 1000;
    }
  };
  const start = () => {
    if (disposed || ended) return;
    clearTimeout(launch);
    launch = undefined;
    refreshDeadline();
    if (ended) return;
    const elapsed = offset();
    if (elapsed < 0) {
      launch = setTimeout(start, Math.ceil(-elapsed));
      return;
    }
    if (seek && elapsed >= durationMs) return stop();
    sync();
    if (ended) return;
    if (!attempt) beforeStart?.();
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
    timeupdate: () => {
      // Once the media clock is running, correct any startup delay beyond the seek tolerance.
      if (!checkStartup || !started || audio.seeking || audio.currentTime < 0.1) return;
      checkStartup = false;
      seek = true;
      sync();
    },
    waiting: () => {
      // Recover from a stalled spin without treating the seek itself as another stall.
      if (scheduled && !audio.seeking) seek = true;
      update("waiting");
    },
    pause: () => update("paused"),
    ended: finish,
    error: finish,
  };
  for (const [name, handler] of Object.entries(handlers)) audio.addEventListener(name, handler);
  start();
  return {
    stop,
    refreshDeadline() {
      if (launch !== undefined) {
        start();
        return;
      }
      refreshDeadline();
      if (scheduled && started && !audio.paused && !audio.seeking) {
        seek = true;
        sync();
      }
    },
    play() {
      if (scheduled || !started) seek = true;
      start();
    },
    dispose() {
      disposed = true;
      clearTimeout(launch);
      clearTimeout(deadline);
      for (const [name, handler] of Object.entries(handlers)) audio.removeEventListener(name, handler);
      audio.pause();
    },
  };
}
