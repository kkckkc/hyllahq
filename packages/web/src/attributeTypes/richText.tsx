import { t } from '../i18n/i18n';
import type { Attribute } from '@hyllahq/api-types/attributesContract';
import styles from '../catalog/EntityDetailPage.module.css';
import { severityOf, textDrafts, textGrid } from './drafts';
import { LengthFields } from './LengthFields';
import { SettingsGrid } from './SettingsGrid';
import { defineWidget, type InputProps, type SettingsProps } from './widget';

type Config = Extract<Attribute, { type: 'rich_text' }>['config'];

const ValueField = ({ attribute, draft, disabled, lang, onChange }: InputProps) =>
  draft.kind !== 'text' ? null : (
    <textarea
      className={styles.textarea}
      lang={lang}
      aria-label={attribute.label}
      rows={4}
      disabled={disabled}
      value={draft.text}
      onChange={event => onChange({ kind: 'text', text: event.target.value })}
    />
  );

const Settings = (props: SettingsProps) => (
  <SettingsGrid>
    <LengthFields {...props} maximumLabel={t('attributeTypes.maximumLengthVisibleCharacters')} />
  </SettingsGrid>
);

export const richTextWidget = defineWidget<Config>({
  Input: ValueField,
  ...textDrafts,
  settings: {
    fromConfig: config => ({
      minLength: config.min_length ?? null,
      maxLength: config.max_length ?? null
    }),
    toConfig: draft => ({
      ...(draft.minLength === null ? {} : { min_length: draft.minLength }),
      ...(draft.maxLength === null ? {} : { max_length: draft.maxLength }),
      ...severityOf(draft)
    }),
    Component: Settings,
    severity: true,
    hidden: true
  },
  sample: () => [t('attributeTypes.sampleRichText'), ''],
  grid: textGrid
});
