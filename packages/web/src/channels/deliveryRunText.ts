import {
  DELIVERY_ALL_REJECTED_MESSAGE,
  type DeliveryReason,
  type DeliveryRun
} from '@hyllahq/api-types/deliveriesContract';
import { formatSize } from '../assets/assetFormat';
import { format, t } from '../i18n/i18n';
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
  assets_only,
  content,
  delist,
  fast_path,
  release_id
}: Pick<DeliveryRun, 'assets_only' | 'content' | 'delist' | 'fast_path' | 'release_id'>) => {
  if (assets_only) return t('channels.assetFilesRun');
  if (delist) return t('channels.delistRun');
  if (fast_path) return t('channels.fastPath');
  if (content !== null)
    return t(content === 'full' ? 'targets.sendEverything' : 'targets.sendChanges');
  return release_id === null ? t('channels.runFull') : t('channels.releaseSource');
};

/** How many records a delivery sent, and took off if any. */
export const deliveryRecords = ({
  records,
  removed_records
}: Pick<DeliveryRun, 'records' | 'removed_records'>) =>
  removed_records === 0
    ? format().number(records)
    : t('channels.deliverySentRemoved', { sent: records, removed: removed_records });

/** What became of the files of assets of a delivery; null when it had none. */
export const deliveryFiles = ({
  assets_uploaded,
  assets_bytes,
  assets_skipped,
  assets_failed
}: Pick<DeliveryRun, 'assets_uploaded' | 'assets_bytes' | 'assets_skipped' | 'assets_failed'>) => {
  const parts = [
    ...(assets_uploaded > 0
      ? [t('channels.filesUploaded', { count: assets_uploaded, size: formatSize(assets_bytes) })]
      : []),
    ...(assets_skipped > 0 ? [t('channels.filesThere', { count: assets_skipped })] : []),
    ...(assets_failed > 0 ? [t('channels.filesFailed', { count: assets_failed })] : [])
  ];
  return parts.length === 0 ? null : parts.join(', ');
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
