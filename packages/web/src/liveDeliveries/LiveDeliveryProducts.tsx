import type { LiveDelivery } from '@hyllahq/api-types/liveDeliveriesContract';
import { CriteriaSummary } from '../criteria/CriteriaSummary';
import { t } from '../i18n/i18n';
import { withoutPlace } from './liveDeliveryText';

/** Which products a live delivery sends, in words. */
export const LiveDeliveryProducts = ({
  delivery: { selection, criteria }
}: {
  delivery: Pick<LiveDelivery, 'selection' | 'criteria'>;
}) => {
  if (selection === null || criteria === null) return <>{t('liveDeliveries.everything')}</>;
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
