/**
 * A minimal Prometheus registry: an HTTP request counter and duration histogram, plus a few
 * process gauges. Rendered in the Prometheus text exposition format.
 */

const buckets = [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10];

type Labels = { method: string; route: string; status: string };

const escapeLabel = (value: string) =>
  value.replaceAll('\\', '\\\\').replaceAll('\n', '\\n').replaceAll('"', '\\"');

const labelString = (labels: Record<string, string>) =>
  Object.entries(labels)
    .map(([key, value]) => `${key}="${escapeLabel(value)}"`)
    .join(',');

const keyOf = (labels: Labels) => `${labels.method}\u0000${labels.route}\u0000${labels.status}`;

/**
 * Collapses ids, so that the route label has a small, bounded set of values. Anything that is not
 * part of the API is reported as a single `static` route.
 */
export const routeLabel = (pathname: string): string => {
  if (pathname !== '/api' && !pathname.startsWith('/api/')) return 'static';
  return pathname
    .split('/')
    .map(segment =>
      /^\d+$/.test(segment) || /^[0-9a-f-]{16,}$/i.test(segment) || segment.length > 32
        ? ':id'
        : segment
    )
    .join('/');
};

export type Metrics = {
  observeRequest: (labels: Labels, durationSeconds: number) => void;
  render: () => string;
};

export const createMetrics = (): Metrics => {
  const startedAt = Date.now() / 1000;
  const requests = new Map<string, { labels: Labels; count: number }>();
  const durations = new Map<
    string,
    { labels: Labels; counts: number[]; sum: number; count: number }
  >();

  return {
    observeRequest: (labels, durationSeconds) => {
      const key = keyOf(labels);
      const counter = requests.get(key) ?? { labels, count: 0 };
      counter.count += 1;
      requests.set(key, counter);

      const histogram = durations.get(key) ?? {
        labels,
        counts: buckets.map(() => 0),
        sum: 0,
        count: 0
      };
      buckets.forEach((bound, index) => {
        if (durationSeconds <= bound) histogram.counts[index] = (histogram.counts[index] ?? 0) + 1;
      });
      histogram.sum += durationSeconds;
      histogram.count += 1;
      durations.set(key, histogram);
    },

    render: () => {
      const lines: string[] = [];

      lines.push('# HELP http_requests_total Total number of HTTP requests.');
      lines.push('# TYPE http_requests_total counter');
      for (const { labels, count } of requests.values()) {
        lines.push(`http_requests_total{${labelString(labels)}} ${count}`);
      }

      lines.push('# HELP http_request_duration_seconds HTTP request duration in seconds.');
      lines.push('# TYPE http_request_duration_seconds histogram');
      for (const { labels, counts, sum, count } of durations.values()) {
        buckets.forEach((bound, index) => {
          lines.push(
            `http_request_duration_seconds_bucket{${labelString({ ...labels, le: String(bound) })}} ${counts[index]}`
          );
        });
        lines.push(
          `http_request_duration_seconds_bucket{${labelString({ ...labels, le: '+Inf' })}} ${count}`
        );
        lines.push(`http_request_duration_seconds_sum{${labelString(labels)}} ${sum}`);
        lines.push(`http_request_duration_seconds_count{${labelString(labels)}} ${count}`);
      }

      const memory = process.memoryUsage();
      lines.push('# HELP process_start_time_seconds Start time of the process since the epoch.');
      lines.push('# TYPE process_start_time_seconds gauge');
      lines.push(`process_start_time_seconds ${startedAt}`);
      lines.push('# HELP process_resident_memory_bytes Resident memory size in bytes.');
      lines.push('# TYPE process_resident_memory_bytes gauge');
      lines.push(`process_resident_memory_bytes ${memory.rss}`);
      lines.push('# HELP nodejs_heap_used_bytes Used heap size in bytes.');
      lines.push('# TYPE nodejs_heap_used_bytes gauge');
      lines.push(`nodejs_heap_used_bytes ${memory.heapUsed}`);
      lines.push('# HELP process_cpu_seconds_total Total user and system CPU time in seconds.');
      lines.push('# TYPE process_cpu_seconds_total counter');
      const cpu = process.cpuUsage();
      lines.push(`process_cpu_seconds_total ${(cpu.user + cpu.system) / 1e6}`);

      return `${lines.join('\n')}\n`;
    }
  };
};
