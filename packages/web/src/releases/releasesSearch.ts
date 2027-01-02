import {
  type ReleaseGroup,
  releaseGroupSchema
} from '@hyllahq/api-types/workspaceReleasesContract';

/** How long ago a listed release was made at most, in days. */
export const PERIODS = { month: 30, quarter: 90, year: 365 } as const;
export type Period = keyof typeof PERIODS;

/** What the list of releases is limited to, as its address tells. */
export type ReleasesSearch = {
  group?: ReleaseGroup;
  channel?: string;
  target?: string;
  period?: Period;
  q?: string;
};

const isPeriod = (value: unknown): value is Period =>
  typeof value === 'string' && Object.hasOwn(PERIODS, value);

const text = (value: unknown) =>
  // The address of a search for a number holds one
  typeof value === 'string' || typeof value === 'number' ? String(value) : '';

/** Keeps what the list knows of an address, and leaves the rest and what is empty out. */
export const readReleasesSearch = (search: Record<string, unknown>): ReleasesSearch => {
  const group = releaseGroupSchema.safeParse(search['group']).data;
  const [channel, target, q] = [search['channel'], search['target'], search['q']].map(text);
  return {
    ...(group === undefined ? {} : { group }),
    ...(channel ? { channel } : {}),
    ...(target ? { target } : {}),
    ...(isPeriod(search['period']) ? { period: search['period'] } : {}),
    ...(q ? { q } : {})
  };
};

/** From the start of a day, so that it stays the same while the list is open. */
export const periodStart = (period: Period, now = new Date()) => {
  const start = new Date(now);
  start.setDate(start.getDate() - PERIODS[period]);
  start.setHours(0, 0, 0, 0);
  return start.toISOString();
};
