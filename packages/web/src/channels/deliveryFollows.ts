import { type DeliveryTarget, supportsReleases } from '@hyllahq/api-types/deliveriesContract';
import { t } from '../i18n/i18n';

/** Why the target cannot be sent releases; null when it can. */
export const releaseProblem = ({ format, follows }: Pick<DeliveryTarget, 'format' | 'follows'>) => {
  if (!supportsReleases(format)) return t('channels.followsOnlyLive');
  return follows === 'live' ? t('channels.followsTakesNoReleases') : null;
};
