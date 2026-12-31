import {
  DELIVERY_ALL_REJECTED_MESSAGE,
  type DeliveryReason,
  type DeliveryRun
} from '@hyllahq/api-types/deliveriesContract';
import { t } from '../i18n/i18n';
import type { DotTone } from '../lib/StatusDot';

/** How far a delivery has come, or how it ended. */
export const deliveryStatus = ({ status }: Pick<DeliveryRun, 'status'>) => {
  switch (status) {
    case 'queued':
      return t('channels.deliveryQueued');
    case 'running':
      return t('channels.deliveryRunning');
    case 'succeeded':
      return t('channels.deliverySucceeded');
    case 'skipped':
      return t('common.skipped');
    case 'failed':
      return t('channels.deliveryFailed');
  }
};

/** What a delivery was of. */
export const deliveryKind = ({
  delist,
  fast_path,
  release_id
}: Pick<DeliveryRun, 'delist' | 'fast_path' | 'release_id'>) => {
  if (delist) return t('channels.delistRun');
  if (fast_path) return t('channels.fastPath');
  return release_id === null ? t('channels.runFull') : t('channels.releaseSource');
};

export const deliveryReason = (reason: DeliveryReason) => t(`channels.deliveryReason_${reason}`);

/** Why nothing was sent, or what went wrong; null when nothing did. */
export const deliveryProblem = ({ reason, error }: Pick<DeliveryRun, 'reason' | 'error'>) => {
  if (reason !== null) return deliveryReason(reason);
  return error === DELIVERY_ALL_REJECTED_MESSAGE ? t('channels.deliveryAllRejected') : error;
};

/** Whether a delivery went well, as the colour of its dot. */
export const deliveryTone = ({
  status,
  rejected_records
}: Pick<DeliveryRun, 'status' | 'rejected_records'>): DotTone => {
  if (status === 'failed') return 'bad';
  if (status === 'skipped') return 'idle';
  if (status !== 'succeeded') return 'info';
  return (rejected_records ?? 0) > 0 ? 'warn' : 'good';
};
