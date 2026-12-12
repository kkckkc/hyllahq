/**
 * What HyllaHQ should manage with a catalog of 100 000 products, on SQLite and PostgreSQL. Latency
 * is the 95th percentile with one user at a time. Kept in step with docs/performance.md.
 */
export const LATENCY_TARGETS_MS = {
  read_record: 200,
  search: 500,
  text_search: 1000,
  facets: 1000,
  write: 500,
  records_page: 2000,
  completeness: 2000
} as const;

/** The fewest records a background job should get through each second. */
export const THROUGHPUT_TARGETS = { export: 200, import: 100 } as const;

export type LatencyTarget = keyof typeof LATENCY_TARGETS_MS;
export type ThroughputTarget = keyof typeof THROUGHPUT_TARGETS;

/** The nearest-rank percentile: the smallest time that `percent` of the times are within. */
export const percentile = (times: readonly number[], percent: number) => {
  if (times.length === 0) throw new Error('No times to take a percentile of');
  const sorted = times.toSorted((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil((percent / 100) * sorted.length) - 1)]!;
};

export type Result =
  | {
      kind: 'latency';
      name: string;
      target: LatencyTarget;
      p50: number;
      p95: number;
      samples: number;
    }
  | { kind: 'throughput'; name: string; target: ThroughputTarget; perSecond: number };

export const meetsTarget = (result: Result) =>
  result.kind === 'latency'
    ? result.p95 <= LATENCY_TARGETS_MS[result.target]
    : result.perSecond >= THROUGHPUT_TARGETS[result.target];

/** One line of the report: what was measured, against what, and whether that is enough. */
export const describeResult = (result: Result) => {
  const verdict = meetsTarget(result) ? 'ok  ' : 'MISS';
  const measured =
    result.kind === 'latency'
      ? `p50 ${Math.round(result.p50)} ms, p95 ${Math.round(result.p95)} ms ` +
        `(target ${LATENCY_TARGETS_MS[result.target]} ms)`
      : `${Math.round(result.perSecond)} records/s ` +
        `(target ${THROUGHPUT_TARGETS[result.target]} records/s)`;
  return `${verdict}  ${result.name.padEnd(46)} ${measured}`;
};
