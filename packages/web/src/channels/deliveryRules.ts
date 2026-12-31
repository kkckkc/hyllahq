import type { DeliveryValidationRule } from '@hyllahq/api-types/deliveriesContract';
import { t } from '../i18n/i18n';

/** A rule as it is edited: what is not entered yet is an empty text. */
export type DeliveryRuleRow = Omit<DeliveryValidationRule, 'max_length' | 'allowed_values'> & {
  id: string;
  maximum: string;
  values: { id: string; value: string }[];
};

export const deliveryRuleRow = (): DeliveryRuleRow => ({
  id: crypto.randomUUID(),
  field: '',
  required: true,
  maximum: '',
  values: []
});

export const validationRulesOf = (rows: DeliveryRuleRow[]): DeliveryValidationRule[] =>
  rows.map(({ field, required, type, maximum, values }) => ({
    field,
    required,
    type,
    ...(type === 'string' && maximum !== '' && { max_length: Number(maximum) }),
    ...(type === 'string' &&
      values.length > 0 && { allowed_values: values.map(item => item.value) })
  }));

export const deliveryTypeLabel = (type: NonNullable<DeliveryValidationRule['type']>) =>
  t(`channels.deliveryType_${type}`);
