import {
  deliveryValueTypes,
  type DeliveryValidationRule
} from '@hyllahq/api-types/deliveriesContract';
import { Button } from '@hyllahq/components/Button';
import { Field, FieldLabel } from '@hyllahq/components/Field';
import { Fieldset, FieldsetLegend } from '@hyllahq/components/Fieldset';
import { Input } from '@hyllahq/components/Input';
import { t } from '../i18n/i18n';
import styles from './ChannelsPage.module.css';

export type DeliveryRuleRow = Omit<DeliveryValidationRule, 'max_length' | 'allowed_values'> & {
  id: string;
  maximum: string;
  values: { id: string; value: string }[];
};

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

export const DeliveryRuleEditor = ({
  rows,
  onChange
}: {
  rows: DeliveryRuleRow[];
  onChange: (rules: DeliveryRuleRow[]) => void;
}) => {
  const change = (id: string, patch: Partial<DeliveryRuleRow>) =>
    onChange(rows.map(row => (row.id === id ? { ...row, ...patch } : row)));

  return (
    <Fieldset>
      <FieldsetLegend>{t('channels.deliveryValidation')}</FieldsetLegend>
      <div className={styles.links}>
        <p className={styles.muted}>{t('channels.deliveryValidationHint')}</p>
        {rows.map(row => (
          <Fieldset key={row.id}>
            <Field>
              <FieldLabel>{t('channels.deliveryExportedField')}</FieldLabel>
              <Input
                required
                maxLength={100}
                value={row.field}
                onChange={event => change(row.id, { field: event.target.value })}
              />
            </Field>
            <Field>
              <FieldLabel>{t('channels.deliveryValueType')}</FieldLabel>
              <select
                className={styles.select}
                value={row.type ?? ''}
                onChange={event =>
                  change(row.id, {
                    type: deliveryValueTypes.find(type => type === event.target.value)
                  })
                }
              >
                <option value="">{t('channels.deliveryAnyType')}</option>
                {deliveryValueTypes.map(type => (
                  <option key={type} value={type}>
                    {deliveryTypeLabel(type)}
                  </option>
                ))}
              </select>
            </Field>
            <label className={styles.inline}>
              <input
                type="checkbox"
                checked={row.required}
                onChange={event => change(row.id, { required: event.target.checked })}
              />
              {t('common.required')}
            </label>
            {row.type === 'string' && (
              <>
                <Field>
                  <FieldLabel>{t('channels.deliveryMaxLength')}</FieldLabel>
                  <Input
                    type="number"
                    min={1}
                    value={row.maximum}
                    onChange={event => change(row.id, { maximum: event.target.value })}
                  />
                </Field>
                {row.values.map(item => (
                  <div key={item.id} className={styles.link}>
                    <textarea
                      className={styles.template}
                      aria-label={t('channels.deliveryAllowedValue')}
                      required
                      maxLength={500}
                      rows={1}
                      value={item.value}
                      onChange={event =>
                        change(row.id, {
                          values: row.values.map(value =>
                            value.id === item.id ? { ...value, value: event.target.value } : value
                          )
                        })
                      }
                    />
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() =>
                        change(row.id, { values: row.values.filter(value => value.id !== item.id) })
                      }
                    >
                      {t('channels.deliveryRemoveValue')}
                    </Button>
                  </div>
                ))}
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={row.values.length >= 100}
                  onClick={() =>
                    change(row.id, {
                      values: [...row.values, { id: crypto.randomUUID(), value: '' }]
                    })
                  }
                >
                  {t('channels.deliveryAddValue')}
                </Button>
              </>
            )}
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => onChange(rows.filter(rule => rule.id !== row.id))}
            >
              {t('channels.deliveryRemoveRule')}
            </Button>
          </Fieldset>
        ))}
        <div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={rows.length >= 100}
            onClick={() =>
              onChange([
                ...rows,
                { id: crypto.randomUUID(), field: '', required: true, maximum: '', values: [] }
              ])
            }
          >
            {t('channels.deliveryAddRule')}
          </Button>
        </div>
      </div>
    </Fieldset>
  );
};
