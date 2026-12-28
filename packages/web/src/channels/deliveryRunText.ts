import {
  DELIVERY_ALL_REJECTED_MESSAGE,
  type DeliveryReason,
  type DeliveryRun
} from '@hyllahq/api-types/deliveriesContract';
import { t } from '../i18n/i18n';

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

export const deliveryReason = (reason: DeliveryReason) => t(`channels.deliveryReason_${reason}`);

/** Why nothing was sent, or what went wrong; null when nothing did. */
export const deliveryProblem = ({ reason, error }: Pick<DeliveryRun, 'reason' | 'error'>) => {
  if (reason !== null) return deliveryReason(reason);
  return error === DELIVERY_ALL_REJECTED_MESSAGE ? t('channels.deliveryAllRejected') : error;
};
