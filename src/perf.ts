declare const GENKO_PERF: boolean | undefined;

export const IS_PERF_ENABLED = typeof GENKO_PERF !== "undefined" && GENKO_PERF;

interface SpanStatistics {
  count: number;
  total: number;
  max: number;
  samples: number[];
}

const statisticsByName = new Map<string, SpanStatistics>();

export function perfSpan<T>(name: string, run: () => T): T {
  if (!IS_PERF_ENABLED) return run();
  const start = performance.now();
  try {
    return run();
  } finally {
    const end = performance.now();
    performance.measure(`genko:${name}`, { start, end });
    record(name, end - start);
  }
}

function record(name: string, ms: number): void {
  let statistics = statisticsByName.get(name);
  if (!statistics) {
    statistics = { count: 0, total: 0, max: 0, samples: [] };
    statisticsByName.set(name, statistics);
  }
  statistics.count++;
  statistics.total += ms;
  statistics.max = Math.max(statistics.max, ms);
  statistics.samples.push(ms);
}

export interface PerfRow {
  name: string;
  count: number;
  meanMs: number;
  p95Ms: number;
  maxMs: number;
  totalMs: number;
}

export function perfSummary(): PerfRow[] {
  const rows: PerfRow[] = [];
  for (const [name, statistics] of statisticsByName) {
    const sorted = [...statistics.samples].sort((a, b) => a - b);
    const p95 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] ?? 0;
    rows.push({
      name,
      count: statistics.count,
      meanMs: round(statistics.total / statistics.count),
      p95Ms: round(p95),
      maxMs: round(statistics.max),
      totalMs: round(statistics.total),
    });
  }
  return rows.sort((a, b) => b.totalMs - a.totalMs);
}

export function perfReset(): void {
  statisticsByName.clear();
  performance.clearMeasures();
}

function round(ms: number): number {
  return Math.round(ms * 1000) / 1000;
}
