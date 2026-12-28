import type { DeliveryTarget } from '@hyllahq/api-types/deliveriesContract';
import type { LiveDelivery, LiveRun } from '@hyllahq/api-types/liveDeliveriesContract';
import type { RecordFilter } from '@hyllahq/api-types/recordFilter';
import { format, t } from '../i18n/i18n';

/** How a run went, with the reason when it reached no target. */
export const liveRunResult = ({ status, reason }: Pick<LiveRun, 'status' | 'reason'>) =>
  [
    t(`liveDeliveries.status_${status}`),
    ...(reason === null ? [] : [t(`liveDeliveries.reason_${reason}`)])
  ].join(': ');

/** Whether it waits, and for what. */
export const liveDeliveryState = ({
  paused,
  next_run_at
}: Pick<LiveDelivery, 'paused' | 'next_run_at'>) => {
  if (paused) return t('recurring.paused');
  return next_run_at === null
    ? ''
    : t('recurring.nextRun', { date: format().dateTime(next_run_at) });
};

/** Why a target cannot be chosen for a live delivery; null when it can. */
export const targetProblem = (
  { follows, live_delivery }: Pick<DeliveryTarget, 'follows' | 'live_delivery'>,
  /** The live delivery that is edited */
  id: string | undefined
) => {
  if (follows === 'releases') return t('liveDeliveries.followsReleases');
  if (follows === null) return t('liveDeliveries.followsUndecided');
  return live_delivery !== null && live_delivery.id !== id
    ? t('liveDeliveries.inAnother', { name: live_delivery.name })
    : null;
};

/** The criteria without where they are scored, which is the channel and language of each target. */
export const withoutPlace = (filter: RecordFilter): RecordFilter => ({
  ...filter,
  conditions: filter.conditions.map(condition =>
    condition.field === 'completeness' || condition.field === 'readiness'
      ? { ...condition, channel: '', locale: '' }
      : condition
  )
});
