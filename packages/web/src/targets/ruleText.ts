import type { DeliveryRuleRow } from '../channels/DeliveryRuleEditor';
import { deliveryTypeLabel } from '../channels/DeliveryRuleEditor';
import { t } from '../i18n/i18n';

/** What the values of a field are checked for, such as `Required · Text · at most 150 characters`. */
export const ruleWords = (
  rules: readonly Omit<DeliveryRuleRow, 'id'>[],
  field: string
): string | null => {
  const words = rules
    .filter(rule => rule.field === field)
    .flatMap(({ required, type, maximum, values }) => [
      ...(required ? [t('common.required')] : []),
      ...(type === undefined ? [] : [deliveryTypeLabel(type)]),
      ...(type === 'string' && maximum !== ''
        ? [t('channels.atMostCharacters', { count: Number(maximum) })]
        : []),
      ...(type === 'string' && values.length > 0
        ? [values.map(({ value }) => value).join(', ')]
        : [])
    ]);
  return words.length === 0 ? null : words.join(' · ');
};
