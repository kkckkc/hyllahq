import type { DeliveryTarget, LivePreview } from '@hyllahq/api-types/deliveriesContract';
import type { RecordFilter } from '@hyllahq/api-types/recordFilter';
import { deliveryReason, deliveryStatus } from '../channels/deliveryRunText';
import { format, t } from '../i18n/i18n';
import { ago } from '../lib/ago';

/** The criteria without where they are scored, which is the channel and language of the target. */
export const withoutPlace = (filter: RecordFilter): RecordFilter => ({
  ...filter,
  conditions: filter.conditions.map(condition =>
    condition.field === 'completeness' || condition.field === 'readiness'
      ? { ...condition, channel: '', locale: '' }
      : condition
  )
});

/** What decides when a target is sent something. */
export type Updates = 'automatic' | 'manual' | 'releases';

/** How a target is updated; null while it takes both live data and releases. */
export const updatesOf = ({
  follows,
  live
}: Pick<DeliveryTarget, 'follows' | 'live'>): Updates | null => {
  if (follows === null || follows === 'releases') return follows;
  return live === null ? 'manual' : 'automatic';
};

/** How a target is updated, in a word or two. */
export const updatesLabel = (target: Pick<DeliveryTarget, 'follows' | 'live'>) => {
  const updates = updatesOf(target);
  return updates === null ? t('channels.followsNeedsChoice') : t(`targets.${updates}`);
};

/** Whether nothing is sent to it by itself, though it could be. */
export const isPaused = ({ enabled, live }: Pick<DeliveryTarget, 'enabled' | 'live'>) =>
  !enabled || live?.paused === true;

/** When a target is sent something next, be it everything or only changes; null when it is not. */
export const nextRunOf = ({ live }: Pick<DeliveryTarget, 'live'>) =>
  [live?.next_run_at, live?.next_full_run_at]
    .filter(at => at != null)
    .toSorted((a, b) => Date.parse(a) - Date.parse(b))[0] ?? null;

/** Whether the target waits, and until when; empty when there is nothing to tell. */
export const targetState = (target: Pick<DeliveryTarget, 'enabled' | 'live'>) => {
  if (isPaused(target)) return t('recurring.paused');
  const next = nextRunOf(target);
  return next === null ? '' : t('recurring.nextRun', { date: format().dateTime(next) });
};

/** How the last delivery went, and how long ago. */
export const lastResult = ({ last_run }: Pick<DeliveryTarget, 'last_run'>) =>
  last_run === null
    ? t('channels.neverDelivered')
    : [
        deliveryStatus(last_run),
        ...(last_run.finished_at === null ? [] : [ago(last_run.finished_at)])
      ].join(' · ');

/** How many products criteria find for a target, or why they find none. */
export const matchText = ({ matched, problem }: LivePreview) =>
  problem === null ? t('targets.matchCount', { count: matched ?? 0 }) : deliveryReason(problem);
