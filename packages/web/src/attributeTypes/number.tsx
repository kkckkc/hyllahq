import { fromDecimalText, toDecimalText } from '../i18n/decimalText';
import { format, t } from '../i18n/i18n';
import type { Attribute } from '@hyllahq/api-types/attributesContract';
import { NumberField } from '@hyllahq/components/NumberField';
import { SettingRow, SettingsGrid } from './SettingsGrid';
import { numeric, severityOf, str, textDrafts, textGrid, uniqueOf } from './drafts';
import { TextInput } from './TextInput';
import { defineWidget, type InputProps, type SettingsProps } from './widget';

type Config = Extract<Attribute, { type: 'number' }>['config'];

const ValueField = (props: InputProps) => <TextInput {...props} inputMode="decimal" />;

const Settings = ({ draft, change }: SettingsProps) => (
  <SettingsGrid>
    <SettingRow label={t('attributeTypes.decimalPlaces')}>
      <NumberField
        min={0}
        max={10}
        step={1}
        value={draft.decimals}
        onValueChange={decimals => change({ decimals: decimals ?? 0 })}
      />
    </SettingRow>
    <SettingRow label={t('common.minimum2')}>
      <NumberField value={draft.min} onValueChange={min => change({ min })} />
    </SettingRow>
    <SettingRow label={t('attributeTypes.maximum2')}>
      <NumberField value={draft.max} onValueChange={max => change({ max })} />
    </SettingRow>
  </SettingsGrid>
);

export const numberWidget = defineWidget<Config>({
  Input: ValueField,
  ...textDrafts,
  draftFrom: value => ({ kind: 'text', text: toDecimalText(str(value)) }),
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
  sample: draft => [
    format().number(133, {
      minimumFractionDigits: draft.decimals,
      maximumFractionDigits: draft.decimals
    }),
    ''
  ],
  grid: {
    ...textGrid,
    textOf: value => toDecimalText(str(value)),
    check: text =>
      Number.isFinite(Number(fromDecimalText(text))) ? null : t('attributeTypes.notANumber')
  }
});
