export const SPEECH_MOUTH = Object.freeze({
  sensitivity: 1.22,
  maxOpening: 1,
  noiseGate: 0.006,
  referenceFloor: 0.032,
  attackMs: 22,
  releaseMs: 78,
  normalizationMs: 850,
  shapeScale: 0.054,
});

export function speechEnvelope(level, previous, elapsed, tuning = SPEECH_MOUTH) {
  const reference = Math.max(tuning.referenceFloor, level, previous.reference * Math.exp(-elapsed / tuning.normalizationMs));
  const strength = Math.max(0, level - tuning.noiseGate) / reference;
  const target = Math.min(tuning.maxOpening, Math.sqrt(strength) * tuning.sensitivity);
  const smoothing = target > previous.open ? tuning.attackMs : tuning.releaseMs;
  return { reference, open: previous.open + (target - previous.open) * (1 - Math.exp(-elapsed / smoothing)) };
}

export function createSpeechAnalysis() {
  let context, analyser, current, connected, lastAt;
  let sources = new WeakMap();
  let envelope = { reference: 0, open: 0 };
  const samples = new Float32Array(512);
  function disconnect() {
    connected?.disconnect();
    connected = null;
    lastAt = null;
    envelope = { reference: 0, open: 0 };
  }
  function connect() {
    if (!current || connected || context?.state !== "running") return;
    try {
      let source = sources.get(current);
      if (!source) {
        source = context.createMediaElementSource(current);
        sources.set(current, source);
      }
      source.connect(analyser);
      connected = source;
    } catch { /* Media playback still works when Web Audio is unavailable. */ }
  }
  function activate() {
    try {
      const AudioContext = window.AudioContext || window.webkitAudioContext;
      if (!AudioContext) return;
      if (!context) {
        context = new AudioContext();
        analyser = context.createAnalyser();
        analyser.fftSize = samples.length;
        analyser.connect(context.destination);
      }
      if (context.state === "running") connect();
      else void context.resume().then(connect).catch(() => {});
    } catch { /* A blocked audio context never takes over the media element. */ }
  }
  return {
    activate,
    track(audio, playing) {
      if (!playing) {
        if (current === audio) {
          current = null;
          disconnect();
        }
        return;
      }
      if (current !== audio) {
        disconnect();
        current = audio;
      }
      activate();
    },
    sample(now) {
      if (!connected || context.state !== "running" || current.muted || !current.volume || current.paused || current.ended) return 0;
      if (lastAt !== now) {
        analyser.getFloatTimeDomainData(samples);
        let energy = 0;
        for (const sample of samples) energy += sample * sample;
        envelope = speechEnvelope(Math.sqrt(energy / samples.length), envelope, lastAt == null ? 16 : Math.min(now - lastAt, 100));
        lastAt = now;
      }
      return envelope.open;
    },
    close() {
      current = null;
      disconnect();
      void context?.close().catch(() => {});
      context = null;
      analyser = null;
      sources = new WeakMap();
    },
  };
}
