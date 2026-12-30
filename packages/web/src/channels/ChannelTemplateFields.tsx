import type { Locale } from '@hyllahq/api-types/localesContract';
import { Field, FieldDescription, FieldLabel } from '@hyllahq/components/Field';
import { Input } from '@hyllahq/components/Input';
import { t } from '../i18n/i18n';
import { TemplateLimitFields } from '../lib/TemplateLimitFields';
import { listsHint } from '../lib/templateProblem';
import { DEFAULT, type TemplateDraft } from './channelDraft';
import styles from './ChannelsPage.module.css';

/** One field of the channel that is composed from attribute values, such as a title. */
export const ChannelTemplateFields = ({
  draft,
  locales,
  onChange
}: {
  draft: TemplateDraft;
  /** The locales the template can be overridden in */
  locales: Locale[];
  onChange: (draft: TemplateDraft) => void;
}) => {
  const textFor = (locale: string, label: string) => (
    <textarea
      aria-label={label}
      className={styles.template}
      rows={2}
      value={draft.texts[locale] ?? ''}
      onChange={event =>
        onChange({ ...draft, texts: { ...draft.texts, [locale]: event.target.value } })
      }
    />
  );
  return (
    <>
      <Field>
        <FieldLabel>{t('channels.fieldNameInTheChannel')}</FieldLabel>
        <Input
          // Otherwise the browser suggests what was typed in other forms
          autoComplete="off"
          value={draft.target_field}
          onChange={event => onChange({ ...draft, target_field: event.target.value })}
        />
        <FieldDescription>{t('channels.fieldNameHint')}</FieldDescription>
      </Field>
      <div className={styles.links}>
        <span>{t('channels.template')}</span>
        {textFor(DEFAULT, t('channels.template'))}
        <span className={styles.muted}>
          {t('channels.templateHint', { example: '{brand} {name}[ - {color}]' })} {listsHint()}
        </span>
        {locales.map(locale => (
          <details key={locale.code} className={styles.settings}>
            <summary>{t('channels.overrideFor', { locale: locale.label })}</summary>
            {textFor(locale.code, t('channels.overrideFor', { locale: locale.label }))}
          </details>
        ))}
      </div>
      <TemplateLimitFields limit={draft.limit} onChange={limit => onChange({ ...draft, limit })} />
    </>
  );
};
