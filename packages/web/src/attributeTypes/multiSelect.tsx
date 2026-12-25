import { t } from '../i18n/i18n';
import type { Attribute } from '@hyllahq/api-types/attributesContract';
import { Checkbox } from '@hyllahq/components/Checkbox';
import { NumberField } from '@hyllahq/components/NumberField';
import recordStyles from '../catalog/EntityDetailPage.module.css';
import { asList, isEmptyDraft, severityOf } from './drafts';
import { OptionsEditor } from './OptionsEditor';
import { SettingRow, SettingsGrid } from './SettingsGrid';
import { defineWidget, type InputProps, type SettingsProps } from './widget';

type Config = Extract<Attribute, { type: 'multi_select' }>['config'];

const ValueField = ({ attribute, draft, disabled, onChange }: InputProps) =>
  draft.kind !== 'list' || attribute.type !== 'multi_select' ? null : (
    <fieldset className={recordStyles.options} aria-label={attribute.label}>
      {attribute.config.options.map(option => (
        <Checkbox
          key={option.code}
          disabled={disabled || (option.retired && !draft.items.includes(option.code))}
          checked={draft.items.includes(option.code)}
          onCheckedChange={checked =>
            onChange({
              kind: 'list',
              items: checked
                ? [...draft.items, option.code]
                : draft.items.filter(code => code !== option.code)
            })
          }
        >
          {option.label}
        </Checkbox>
      ))}
    </fieldset>
  );

const Settings = ({ draft, change }: SettingsProps) => (
  <>
    <OptionsEditor options={draft.options} onChange={options => change({ options })} />
    <SettingsGrid>
      <SettingRow label={t('attributeTypes.fewestOptions')}>
        <NumberField
          min={1}
          step={1}
          value={draft.minItems}
          onValueChange={minItems => change({ minItems })}
        />
      </SettingRow>
      <SettingRow label={t('attributeTypes.mostOptions')}>
        <NumberField
          min={1}
          step={1}
          value={draft.maxItems}
          onValueChange={maxItems => change({ maxItems })}
        />
      </SettingRow>
    </SettingsGrid>
  </>
);

export const multiSelectWidget = defineWidget<Config>({
  Input: ValueField,
  draftFrom: value => ({ kind: 'list', items: asList(value) }),
  valueFrom: draft => (draft.kind === 'list' ? draft.items : undefined),
  isEmpty: isEmptyDraft,
  settings: {
    fromConfig: config => ({
      options: config.options.map(option => ({ ...option, saved: true })),
      minItems: config.min_items ?? null,
      maxItems: config.max_items ?? null
    }),
    toConfig: draft => ({
      options: draft.options.map(({ code, label, retired }) => ({ code, label, retired })),
      ...(draft.minItems === null ? {} : { min_items: draft.minItems }),
      ...(draft.maxItems === null ? {} : { max_items: draft.maxItems }),
      ...severityOf(draft)
    }),
    Component: Settings,
    severity: true
  },
  sample: draft => [
    draft.options
      .filter(option => !option.retired)
      .slice(0, 2)
      .map(option => option.label)
      .join(', ') || t('attributeTypes.chooseOptions'),
    '▾'
  ]
});
