import type { DeliveryValidationRule } from '@hyllahq/api-types/deliveriesContract';
import type { ColumnRow } from './deliveryTemplateDraft';
import { t } from '../i18n/i18n';

/** A rule as it is edited: what is not entered yet is an empty text. */
export type DeliveryRuleRow = Omit<
  DeliveryValidationRule,
  'max_length' | 'allowed_values' | 'of'
> & {
  id: string;
  /** The id of the column with a template that it is about; null for a field of the channel */
  column: string | null;
  maximum: string;
  values: { id: string; value: string }[];
};

export const deliveryRuleRow = (): DeliveryRuleRow => ({
  id: crypto.randomUUID(),
  field: '',
  column: null,
  required: true,
  maximum: '',
  values: []
});

/** The rows of saved rules, for a target with these columns. */
export const deliveryRuleRowsOf = (
  rules: readonly DeliveryValidationRule[],
  columns: readonly ColumnRow[]
): DeliveryRuleRow[] =>
  rules.map(({ field, of, max_length, allowed_values, ...rule }) => ({
    ...rule,
    id: crypto.randomUUID(),
    field: of === 'column' ? '' : field,
    column: of === 'column' ? (columns.find(({ name }) => name === field)?.id ?? field) : null,
    maximum: max_length === undefined ? '' : String(max_length),
    values: (allowed_values ?? []).map(value => ({ id: crypto.randomUUID(), value }))
  }));

/** The rules that count: one about a column waits while that has no template. */
export const rulesInUse = (rows: readonly DeliveryRuleRow[], columns: readonly ColumnRow[]) =>
  rows.filter(
    ({ column }) =>
      column === null || columns.some(({ id, type }) => id === column && type === 'template')
  );

/** The rules about the values of a column. */
export const rulesOfColumn = (rows: readonly DeliveryRuleRow[], { id, type, field }: ColumnRow) =>
  rows.filter(rule =>
    rule.column === null ? type === 'field' && rule.field === field : rule.column === id
  );

export const validationRulesOf = (
  rows: readonly DeliveryRuleRow[],
  columns: readonly ColumnRow[]
): DeliveryValidationRule[] =>
  rulesInUse(rows, columns).map(({ field, column, required, type, maximum, values }) => ({
    ...(column === null
      ? { field }
      : { field: columns.find(({ id }) => id === column)!.name, of: 'column' as const }),
    required,
    type,
    ...(type === 'string' && maximum !== '' && { max_length: Number(maximum) }),
    ...(type === 'string' &&
      values.length > 0 && { allowed_values: values.map(item => item.value) })
  }));

export const deliveryTypeLabel = (type: NonNullable<DeliveryValidationRule['type']>) =>
  t(`channels.deliveryType_${type}`);
