/** Cuánto se atasca el hilo principal mientras dura un análisis. */
export type Responsiveness =
  | { kind: "longtask"; count: number; maxMs: number; totalMs: number }
  | { kind: "gap"; maxGapMs: number };

const TICK_MS = 16;

/** Donde no hay `longtask`, se mide el mayor hueco entre dos tics. */
export function startMonitor(): () => Promise<Responsiveness> {
  if (PerformanceObserver.supportedEntryTypes.includes("longtask")) {
    const durations: number[] = [];
    const add = (entries: PerformanceEntry[]) => {
      for (const entry of entries) durations.push(entry.duration);
    };
    const observer = new PerformanceObserver((list) => add(list.getEntries()));
    observer.observe({ type: "longtask" });
    return async () => {
      // La entrada de la última tarea llega después de que termine.
      await new Promise((resolve) => setTimeout(resolve, 100));
      add(observer.takeRecords());
      observer.disconnect();
      return {
        kind: "longtask",
        count: durations.length,
        maxMs: Math.max(0, ...durations),
        totalMs: durations.reduce((sum, ms) => sum + ms, 0),
      };
    };
  }

  let previous = performance.now();
  let maxGapMs = 0;
  const tick = () => {
    const now = performance.now();
    maxGapMs = Math.max(maxGapMs, now - previous);
    previous = now;
  };
  const timer = setInterval(tick, TICK_MS);
  return async () => {
    await new Promise((resolve) => setTimeout(resolve, TICK_MS));
    tick();
    clearInterval(timer);
    return { kind: "gap", maxGapMs };
  };
}
