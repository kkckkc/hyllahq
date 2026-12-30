import type { Locale } from '@hyllahq/api-types/localesContract';
import { Field, FieldDescription, FieldLabel } from '@hyllahq/components/Field';
import { Button } from '@hyllahq/components/Button';
import { Input } from '@hyllahq/components/Input';
import { useRef } from 'react';
import { t } from '../i18n/i18n';
import { TemplateLimitFields } from '../lib/TemplateLimitFields';
import { listsHint } from '../lib/templateProblem';
import { DEFAULT, type TemplateDraft } from './channelDraft';
import styles from './ChannelsPage.module.css';

/** One field of the channel that is composed from attribute values, such as a title. */
export const ChannelTemplateFields = ({
  draft,
  locales,
  codes,
  onChange
}: {
  draft: TemplateDraft;
  /** The locales the template can be overridden in */
  locales: Locale[];
  /** The attributes that are offered to be put in the template */
  codes: readonly string[];
  onChange: (draft: TemplateDraft) => void;
}) => {
  const main = useRef<HTMLTextAreaElement>(null);
  const setText = (locale: string, text: string) =>
    onChange({ ...draft, texts: { ...draft.texts, [locale]: text } });
  /** Puts it where the text cursor was, and leaves the cursor after it. */
  const insert = (text: string) => {
    const field = main.current!;
    const { value, selectionStart, selectionEnd } = field;
    const cursor = selectionStart + text.length;
    setText(DEFAULT, value.slice(0, selectionStart) + text + value.slice(selectionEnd));
    requestAnimationFrame(() => {
      field.focus();
      field.setSelectionRange(cursor, cursor);
    });
  };
  const [first, second, third] = codes.map(code => `{${code}}`);
  const examples =
    first === undefined || second === undefined
      ? []
      : [
          { text: `${first} ${second}`, what: t('channels.exampleBeside') },
          { text: `${first} (${second})`, what: t('channels.exampleBrackets') },
          {
            text: `${first}[ - ${second}]${third === undefined ? '' : `[, ${third}]`}`,
            what: t('channels.exampleOptional')
          }
        ];
  const textFor = (locale: string, label: string) => (
    <textarea
      ref={locale === DEFAULT ? main : undefined}
      aria-label={label}
      className={styles.template}
      rows={2}
      value={draft.texts[locale] ?? ''}
      onChange={event => setText(locale, event.target.value)}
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
        {codes.length > 0 && (
          <div className={styles.tokens}>
            <span className={styles.muted}>{t('channels.templateInsert')}</span>
            {codes.map(code => (
              <Button
                key={code}
                variant="outline"
                tone="neutral"
                size="sm"
                aria-label={t('channels.templateInsertOne', { code })}
                onClick={() => insert(`{${code}}`)}
              >
                <code>{`{${code}}`}</code>
              </Button>
            ))}
          </div>
        )}
        {examples.length > 0 && (
          <details className={styles.settings}>
            <summary>{t('channels.templateExamples')}</summary>
            <ul className={styles.examples}>
              {examples.map(({ text, what }) => (
                <li key={text}>
                  <span>
                    <code>{text}</code>
                    <span className={styles.muted}>{what}</span>
                  </span>
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={t('channels.templateUseOne', { template: text })}
                    onClick={() => setText(DEFAULT, text)}
                  >
                    {t('channels.templateUse')}
                  </Button>
                </li>
              ))}
            </ul>
          </details>
        )}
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
