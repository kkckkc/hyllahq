import { t } from '../i18n/i18n';
import type { Attribute } from '@hyllahq/api-types/attributesContract';
import { Field, FieldLabel } from '@hyllahq/components/Field';
import { Input } from '@hyllahq/components/Input';
import { Switch } from '@hyllahq/components/Switch';
import styles from '../attributes/AttributeDialog.module.css';
import { severityOf, textDrafts, textGrid } from './drafts';
import { TextInput } from './TextInput';
import { defineWidget, type InputProps, type SettingsProps } from './widget';

type Config = Extract<Attribute, { type: 'date' }>['config'];

const ValueField = (props: InputProps) => <TextInput {...props} type="date" />;

const Settings = ({ draft, change }: SettingsProps) => (
  <>
    <div className={styles.row}>
      <Field>
        <FieldLabel>{t('attributeTypes.earliestDate')}</FieldLabel>
        <Input
          type="date"
          value={draft.dateMin}
          onChange={event => change({ dateMin: event.target.value })}
        />
      </Field>
      <Field>
        <FieldLabel>{t('attributeTypes.latestDate')}</FieldLabel>
        <Input
          type="date"
          value={draft.dateMax}
          onChange={event => change({ dateMax: event.target.value })}
        />
      </Field>
    </div>
    <Switch checked={draft.notInPast} onCheckedChange={notInPast => change({ notInPast })}>
      {t('attributeTypes.mustNotBeInThe')}
    </Switch>
  </>
);

export const dateWidget = defineWidget<Config>({
  Input: ValueField,
  ...textDrafts,
  settings: {
    fromConfig: config => ({
      dateMin: config.min ?? '',
      dateMax: config.max ?? '',
      notInPast: config.not_in_past ?? false
    }),
    toConfig: draft => ({
      ...(draft.dateMin === '' ? {} : { min: draft.dateMin }),
      ...(draft.dateMax === '' ? {} : { max: draft.dateMax }),
      ...(draft.notInPast ? { not_in_past: true } : {}),
      ...severityOf(draft)
    }),
    Component: Settings,
    severity: true,
    hidden: true
  },
  sample: () => ['2026-09-01', ''],
  grid: {
    ...textGrid,
    input: 'date',
    check: text => (Number.isNaN(Date.parse(text)) ? t('attributeTypes.notADate') : null)
  }
});
