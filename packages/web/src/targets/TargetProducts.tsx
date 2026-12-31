import type { LiveState } from '@hyllahq/api-types/liveDelivery';
import { CriteriaSummary } from '../criteria/CriteriaSummary';
import { t } from '../i18n/i18n';
import { withoutPlace } from './targetText';

/** Which products a target is kept up to date with, in words. */
export const TargetProducts = ({
  settings: { selection, criteria }
}: {
  settings: Pick<NonNullable<LiveState['settings']>, 'selection' | 'criteria'>;
}) => {
  if (selection === null || criteria === null) return <>{t('targets.everything')}</>;
  if (criteria.record_filter === null) return <>{t('recurring.viewGone')}</>;
  return (
    <>
      <CriteriaSummary
        criteria={{
          entity_type_id: selection.entity_type_id,
          record_filter: withoutPlace(criteria.record_filter)
        }}
      />
      {criteria.view !== null && ` · ${t('recurring.follows', { view: criteria.view })}`}
    </>
  );
};
