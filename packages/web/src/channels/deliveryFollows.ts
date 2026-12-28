import { type DeliveryTarget, supportsReleases } from '@hyllahq/api-types/deliveriesContract';
import { t } from '../i18n/i18n';

export const followsLabel = (follows: DeliveryTarget['follows']) => {
  switch (follows) {
    case 'live':
      return t('channels.followsLive');
    case 'releases':
      return t('channels.followsReleases');
    case null:
      return t('channels.followsUndecided');
  }
};

/** Why the target cannot be sent releases; null when it can. */
export const releaseProblem = ({ format, follows }: Pick<DeliveryTarget, 'format' | 'follows'>) => {
  if (!supportsReleases(format)) return t('channels.followsOnlyLive');
  return follows === 'live' ? t('channels.followsTakesNoReleases') : null;
};
