import { fromDecimalText, toDecimalText } from '../i18n/decimalText';
import { format, t } from '../i18n/i18n';
import type { Attribute } from '@hyllahq/api-types/attributesContract';
import { Button } from '@hyllahq/components/Button';
import { Field, FieldDescription, FieldLabel } from '@hyllahq/components/Field';
import { Input } from '@hyllahq/components/Input';
import { NumberField } from '@hyllahq/components/NumberField';
import { Select, SelectContent, SelectItem, SelectTrigger } from '@hyllahq/components/Select';
import styles from '../attributes/AttributeDialog.module.css';
import recordStyles from '../catalog/EntityDetailPage.module.css';
import { isEmptyDraft, isRecord, severityOf, str } from './drafts';
import { defineWidget, type InputProps, type SettingsProps } from './widget';

type Config = Extract<Attribute, { type: 'price' }>['config'];

const ValueField = ({ attribute, draft, disabled, onChange }: InputProps) => {
  if (draft.kind !== 'price') return null;
  const label = attribute.label;
  const currencies = attribute.type === 'price' ? (attribute.config.currencies ?? []) : [];
  const update = (index: number, patch: Partial<{ amount: string; currency: string }>) =>
    onChange({
      kind: 'price',
      rows: draft.rows.map((row, at) => (at === index ? { ...row, ...patch } : row))
    });
  return (
    <div className={recordStyles.rows}>
      {draft.rows.map((row, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: rows have no identity of their own
        <div key={index} className={recordStyles.inline}>
          <Input
            inputMode="decimal"
            aria-label={t('attributeTypes.amount', { label })}
            disabled={disabled}
            value={row.amount}
            onChange={event => update(index, { amount: event.target.value })}
          />
          {currencies.length > 0 ? (
            <Select
              value={row.currency}
              disabled={disabled}
              onValueChange={currency => update(index, { currency: String(currency) })}
            >
              <SelectTrigger aria-label={t('attributeTypes.currency', { label })} />
              <SelectContent>
                {currencies.map(currency => (
                  <SelectItem key={currency} value={currency}>
                    {currency}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : (
            <Input
              aria-label={t('attributeTypes.currency', { label })}
              maxLength={3}
              disabled={disabled}
              value={row.currency}
              onChange={event => update(index, { currency: event.target.value.toUpperCase() })}
            />
          )}
          <Button
            variant="ghost"
            tone="neutral"
            size="sm"
            disabled={disabled}
            onClick={() =>
              onChange({
                kind: 'price',
                rows: draft.rows.filter((_, at) => at !== index)
              })
            }
          >
            {t('common.remove')}
          </Button>
        </div>
      ))}
      <Button
        variant="ghost"
        tone="neutral"
        size="sm"
        disabled={disabled}
        onClick={() =>
          onChange({
            kind: 'price',
            rows: [...draft.rows, { amount: '', currency: currencies[0] ?? '' }]
          })
        }
      >
        {t('attributeTypes.addPrice')}
      </Button>
    </div>
  );
};

const Settings = ({ draft, change }: SettingsProps) => (
  <>
    <Field>
      <FieldLabel>{t('attributeTypes.acceptedCurrencies')}</FieldLabel>
      <Input
        placeholder={t('attributeTypes.eurSek')}
        value={draft.currencies}
        onChange={event => change({ currencies: event.target.value })}
      />
      <FieldDescription>{t('attributeTypes.leaveEmptyToAcceptAny')}</FieldDescription>
    </Field>
    <div className={styles.row}>
      <NumberField
        label={t('attributeTypes.lowestAmount')}
        min={0}
        value={draft.min}
        onValueChange={min => change({ min })}
      />
      <NumberField
        label={t('attributeTypes.highestAmount')}
        min={0}
        value={draft.max}
        onValueChange={max => change({ max })}
      />
    </div>
  </>
);

export const priceWidget = defineWidget<Config>({
  Input: ValueField,
  draftFrom: value => ({
    kind: 'price',
    rows: Array.isArray(value)
      ? value.filter(isRecord).map(row => ({
          amount: toDecimalText(str(row['amount'])),
          currency: str(row['currency'])
        }))
      : []
  }),
  valueFrom: draft =>
    draft.kind === 'price'
      ? draft.rows.map(row => ({ ...row, amount: fromDecimalText(row.amount) }))
      : undefined,
  isEmpty: isEmptyDraft,
  settings: {
    fromConfig: config => ({
      currencies: (config.currencies ?? []).join(', '),
      min: config.min ?? null,
      max: config.max ?? null
    }),
    toConfig: draft => {
      const currencies = draft.currencies
        .split(/[\s,]+/)
        .map(currency => currency.trim().toUpperCase())
        .filter(Boolean);
      return {
        ...(currencies.length === 0 ? {} : { currencies }),
        ...(draft.min === null ? {} : { min: draft.min }),
        ...(draft.max === null ? {} : { max: draft.max }),
        ...severityOf(draft)
      };
    },
    Component: Settings,
    severity: true
  },
  sample: draft => [
    format().number(129, { minimumFractionDigits: 2 }),
    draft.currencies.split(/[\s,]+/)[0]?.toUpperCase() || 'EUR'
  ]
});
