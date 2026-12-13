import type { Attribute } from '@hyllahq/api-types/attributesContract';
import {
  isMeasurementFamily,
  measurementFamilies,
  measurementFamilyNames,
  unitsInFamily
} from '@hyllahq/api-types/measurementUnits';
import { Field, FieldLabel } from '@hyllahq/components/Field';
import { Input } from '@hyllahq/components/Input';
import { NumberField } from '@hyllahq/components/NumberField';
import { Select, SelectContent, SelectItem, SelectTrigger } from '@hyllahq/components/Select';
import styles from '../attributes/AttributeDialog.module.css';
import recordStyles from '../catalog/EntityDetailPage.module.css';
import { isEmptyDraft, isRecord, numeric, severityOf, str } from './drafts';
import { defineWidget, type InputProps, type SettingsProps } from './widget';

type Config = Extract<Attribute, { type: 'measurement' }>['config'];

/** The first unit of a family, for when the family changes. */
const defaultUnitFor = (family: string) =>
  isMeasurementFamily(family) ? (unitsInFamily(family)[0] ?? '') : '';

const ValueField = ({ attribute, draft, disabled, onChange }: InputProps) => {
  if (draft.kind !== 'measurement' || attribute.type !== 'measurement') return null;
  const units = unitsInFamily(attribute.config.family);
  return (
    <div className={recordStyles.inline}>
      <Input
        inputMode="decimal"
        aria-label={attribute.label}
        disabled={disabled}
        value={draft.amount}
        onChange={event => onChange({ ...draft, amount: event.target.value })}
      />
      <Select
        value={draft.unit}
        disabled={disabled}
        onValueChange={unit => onChange({ ...draft, unit: String(unit) })}
      >
        <SelectTrigger aria-label={`${attribute.label} unit`} />
        <SelectContent>
          {units.map(unit => (
            <SelectItem key={unit} value={unit}>
              {unit}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
};

const Settings = ({ draft, editing, change }: SettingsProps) => (
  <div className={styles.row}>
    <Field>
      <FieldLabel>Unit family</FieldLabel>
      <Select
        value={draft.family}
        items={measurementFamilyNames.map(value => ({
          value,
          label: measurementFamilies[value].label
        }))}
        // Not editable once saved: stored values depend on it
        disabled={editing}
        onValueChange={family => {
          if (family && isMeasurementFamily(family)) {
            change({ family, unit: defaultUnitFor(family) });
          }
        }}
      >
        <SelectTrigger />
        <SelectContent>
          {measurementFamilyNames.map(name => (
            <SelectItem key={name} value={name}>
              {measurementFamilies[name].label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </Field>
    <Field>
      <FieldLabel>Default unit</FieldLabel>
      <Select value={draft.unit} onValueChange={unit => unit && change({ unit })}>
        <SelectTrigger />
        <SelectContent>
          {unitsInFamily(draft.family).map(unit => (
            <SelectItem key={unit} value={unit}>
              {unit}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </Field>
    <NumberField
      label={`Minimum (${draft.unit})`}
      value={draft.min}
      onValueChange={min => change({ min })}
    />
    <NumberField
      label={`Maximum (${draft.unit})`}
      value={draft.max}
      onValueChange={max => change({ max })}
    />
    <NumberField
      label="Decimal places"
      min={0}
      max={10}
      step={1}
      value={draft.measurementDecimals}
      onValueChange={measurementDecimals => change({ measurementDecimals })}
    />
  </div>
);

export const measurementWidget = defineWidget<Config>({
  Input: ValueField,
  draftFrom: (value, config) => {
    const record = isRecord(value) ? value : {};
    return {
      kind: 'measurement',
      amount: str(record['amount']),
      unit: str(record['unit'] ?? config.default_unit)
    };
  },
  valueFrom: draft =>
    draft.kind === 'measurement' ? { amount: numeric(draft.amount), unit: draft.unit } : undefined,
  isEmpty: isEmptyDraft,
  settings: {
    fromConfig: config => ({
      family: config.family,
      unit: config.default_unit,
      min: config.min ?? null,
      max: config.max ?? null,
      measurementDecimals: config.decimals ?? null
    }),
    toConfig: draft => ({
      family: draft.family,
      default_unit: draft.unit,
      ...(draft.min === null ? {} : { min: draft.min }),
      ...(draft.max === null ? {} : { max: draft.max }),
      ...(draft.measurementDecimals === null ? {} : { decimals: draft.measurementDecimals }),
      ...severityOf(draft)
    }),
    Component: Settings,
    severity: true
  },
  sample: draft => ['133', draft.unit]
});
