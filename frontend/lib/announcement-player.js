export function startAnnouncementPlayer(audio, { url, durationMs, offset, onState }) {
  let disposed = false;
  let ended = false;
  const update = (state) => { if (!disposed && !ended) onState(state); };
  const sync = () => {
    const elapsed = offset();
    if (elapsed > 400 && elapsed < durationMs) audio.currentTime = elapsed / 1000;
  };
  const finish = () => {
    if (disposed || ended) return;
    onState("ended");
    ended = true;
  };
  const play = () => {
    if (disposed || ended || offset() >= durationMs) return;
    if (audio.readyState >= 1) sync();
    audio.play().catch((error) => {
      if (error.name === "NotAllowedError") update("blocked");
      else if (error.name !== "AbortError") finish();
    });
  };
  const handlers = {
    loadedmetadata: sync,
    playing: () => update("playing"),
    waiting: () => update("waiting"),
    pause: () => update("paused"),
    ended: finish,
    error: finish,
  };
  for (const [name, handler] of Object.entries(handlers)) audio.addEventListener(name, handler);
  audio.preload = "auto";
  audio.src = url;
  const deadline = setTimeout(() => { finish(); audio.pause(); }, Math.max(0, durationMs - offset()));
  play();
  return {
    play,
    dispose() {
      disposed = true;
      clearTimeout(deadline);
      for (const [name, handler] of Object.entries(handlers)) audio.removeEventListener(name, handler);
      audio.pause();
      audio.removeAttribute("src");
      audio.load();
    },
  };
}
