import type { Attribute } from '@hyllahq/api-types/attributesContract';
import { NumberField } from '@hyllahq/components/NumberField';
import styles from '../attributes/AttributeDialog.module.css';
import { numeric, severityOf, textDrafts, textGrid, uniqueOf } from './drafts';
import { TextInput } from './TextInput';
import { defineWidget, type InputProps, type SettingsProps } from './widget';

type Config = Extract<Attribute, { type: 'number' }>['config'];

const ValueField = (props: InputProps) => <TextInput {...props} inputMode="decimal" />;

const Settings = ({ draft, change }: SettingsProps) => (
  <div className={styles.row}>
    <NumberField
      label="Decimal places"
      min={0}
      max={10}
      step={1}
      value={draft.decimals}
      onValueChange={decimals => change({ decimals: decimals ?? 0 })}
    />
    <span />
    <NumberField label="Minimum" value={draft.min} onValueChange={min => change({ min })} />
    <NumberField label="Maximum" value={draft.max} onValueChange={max => change({ max })} />
  </div>
);

export const numberWidget = defineWidget<Config>({
  Input: ValueField,
  ...textDrafts,
  valueFrom: draft => (draft.kind === 'text' ? numeric(draft.text) : undefined),
  settings: {
    fromConfig: config => ({
      decimals: config.decimals,
      unique: config.unique ?? false,
      min: config.min ?? null,
      max: config.max ?? null
    }),
    toConfig: draft => ({
      decimals: draft.decimals,
      ...(draft.min === null ? {} : { min: draft.min }),
      ...(draft.max === null ? {} : { max: draft.max }),
      ...uniqueOf(draft),
      ...severityOf(draft)
    }),
    Component: Settings,
    unique: true,
    severity: true
  },
  sample: draft => [(133).toFixed(draft.decimals), ''],
  grid: {
    ...textGrid,
    check: text => (Number.isFinite(Number(text)) ? null : 'Not a number')
  }
});
