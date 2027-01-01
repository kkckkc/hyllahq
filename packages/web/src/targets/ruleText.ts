import type { DeliveryRuleRow } from '../channels/deliveryRules';
import { deliveryTypeLabel } from '../channels/deliveryRules';
import { t } from '../i18n/i18n';

/** What values are checked for by the rules about them, such as `Required · Text · at most 150 characters`. */
export const ruleWords = (
  rules: readonly Omit<DeliveryRuleRow, 'id' | 'column' | 'field'>[]
): string | null => {
  const words = rules.flatMap(({ required, type, maximum, values }) => [
    ...(required ? [t('common.required')] : []),
    ...(type === undefined ? [] : [deliveryTypeLabel(type)]),
    ...(type === 'string' && maximum !== ''
      ? [t('channels.atMostCharacters', { count: Number(maximum) })]
      : []),
    ...(type === 'string' && values.length > 0 ? [values.map(({ value }) => value).join(', ')] : [])
  ]);
  return words.length === 0 ? null : words.join(' · ');
};
