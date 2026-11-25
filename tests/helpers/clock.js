export function makeClock(start = 10_000) {
  let now = start;
  const timers = new Set();
  return {
    now: () => now,
    set(callback, delay) { const timer = { callback, due: now + delay }; timers.add(timer); return timer; },
    clear(timer) { timers.delete(timer); },
    jump(ms) { now += ms; },
    tick(ms) {
      const until = now + ms;
      for (;;) {
        const next = [...timers].sort((a, b) => a.due - b.due)[0];
        if (!next || next.due > until) break;
        timers.delete(next);
        now = Math.max(now, next.due);
        next.callback();
      }
      now = until;
    },
  };
}
