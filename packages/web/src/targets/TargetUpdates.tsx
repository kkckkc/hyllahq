import type { DeliveryTarget } from '@hyllahq/api-types/deliveriesContract';
import { ReleaseHistoryLabel } from '../channels/ReleaseDialogs';
import { t } from '../i18n/i18n';
import { recurrenceText } from '../recurring/recurrenceText';
import { TargetProducts } from './TargetProducts';
import { updatesOf } from './targetText';

/** How a target is updated, such as `Every hour · Everything` or `By releases · Autumn`. */
export const TargetUpdates = ({ target }: { target: DeliveryTarget }) => {
  const { live, last_run } = target;
  switch (updatesOf(target)) {
    case null:
      return t('channels.followsNeedsChoice');
    case 'manual':
      return t('targets.manual');
    case 'releases':
      return (
        <>
          {t('targets.releases')}
          {last_run !== null && last_run.release_id !== null && (
            <>
              {' · '}
              <ReleaseHistoryLabel channel={target.channel} id={last_run.release_id} />
            </>
          )}
        </>
      );
    case 'automatic':
      return (
        <>
          {recurrenceText(live!.recurrence)}
          {live!.settings !== null && (
            <>
              {' · '}
              <TargetProducts settings={live!.settings} />
            </>
          )}
        </>
      );
  }
};
