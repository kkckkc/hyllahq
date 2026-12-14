import { t } from '../i18n/i18n';
import type { Attribute } from '@hyllahq/api-types/attributesContract';
import { Select, SelectContent, SelectItem, SelectTrigger } from '@hyllahq/components/Select';
import { textDrafts, textGrid } from './drafts';
import { OptionsEditor } from './OptionsEditor';
import { defineWidget, type InputProps, type SettingsProps } from './widget';

type Config = Extract<Attribute, { type: 'select' }>['config'];

const ValueField = ({ attribute, draft, disabled, onChange }: InputProps) =>
  draft.kind !== 'text' || attribute.type !== 'select' ? null : (
    <Select
      value={draft.text === '' ? null : draft.text}
      disabled={disabled}
      onValueChange={value => onChange({ kind: 'text', text: String(value) })}
    >
      <SelectTrigger
        aria-label={attribute.label}
        placeholder={t('attributeTypes.selectAnOption')}
      />
      <SelectContent>
        {attribute.config.options.map(option => (
          <SelectItem key={option.code} value={option.code} disabled={option.retired}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );

const Settings = ({ draft, change }: SettingsProps) => (
  <OptionsEditor options={draft.options} onChange={options => change({ options })} />
);

export const selectWidget = defineWidget<Config>({
  Input: ValueField,
  ...textDrafts,
  settings: {
    fromConfig: config => ({
      options: config.options.map(option => ({ ...option, saved: true }))
    }),
    toConfig: draft => ({
      options: draft.options.map(({ code, label, retired }) => ({ code, label, retired }))
    }),
    Component: Settings
  },
  sample: draft => [
    draft.options.find(option => !option.retired)?.label || t('attributeTypes.chooseAnOption'),
    '▾'
  ],
  grid: {
    ...textGrid,
    options: config => config.options.map(option => ({ value: option.code, label: option.label })),
    check: (text, config) =>
      config.options.some(option => option.code === text) ? null : t('attributeTypes.notAnOption')
  }
});
