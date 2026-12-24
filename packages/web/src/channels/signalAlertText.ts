import type { SignalAlertCondition } from '@hyllahq/api-types/signalAlertsContract';
import { isHigherWorse, type SignalKind } from '@hyllahq/api-types/signalsContract';
import { formatSignal, statusLabel } from '../catalog/signalFormat';
import { format, t } from '../i18n/i18n';

/** What an alert's condition says, such as `Below 4.0` or `Drops by 20%`. */
export const describeCondition = (kind: SignalKind, condition: SignalAlertCondition) => {
  switch (condition.type) {
    case 'statuses':
      return t('signals.alertWhenStatus', {
        statuses: condition.statuses.map(statusLabel).join(', ')
      });
    case 'threshold':
      return t(isHigherWorse(kind) ? 'signals.alertWhenAbove' : 'signals.alertWhenBelow', {
        value: formatSignal(kind, condition.value)
      });
    case 'drop_places':
      return t('signals.alertWhenFalls', { count: condition.places });
    case 'drop_percent': {
      const percent = format().number(condition.percent / 100, {
        style: 'percent',
        maximumFractionDigits: 2
      });
      if (kind === 'search_rank') return t('signals.alertWhenWorsens', { percent });
      return t(isHigherWorse(kind) ? 'signals.alertWhenRises' : 'signals.alertWhenDrops', {
        percent
      });
    }
  }
};
