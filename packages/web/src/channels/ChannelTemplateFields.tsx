import type { Locale } from '@hyllahq/api-types/localesContract';
import { Button } from '@hyllahq/components/Button';
import { useRef } from 'react';
import { t } from '../i18n/i18n';
import { DEFAULT } from './channelDraft';
import { ChoiceSelect } from './ChoiceSelect';
import styles from './ChannelsPage.module.css';

/** As many as can be looked over at a glance; the others are in a list. */
const MOST_BUTTONS = 8;

const codeOf = (placeholder: string) => placeholder.slice(1, -1);

/** The template of a field or a column that is composed from other values, such as a title. */
export const ChannelTemplateFields = ({
  texts,
  locales,
  placeholders,
  hint,
  onChange
}: {
  /** The template of each locale, the default under `''` */
  texts: Record<string, string>;
  /** The locales the template can be overridden in */
  locales: Locale[];
  /** What is offered to be put in the template, such as `{brand}` */
  placeholders: readonly string[];
  /** How a template is written */
  hint: string;
  onChange: (texts: Record<string, string>) => void;
}) => {
  const main = useRef<HTMLTextAreaElement>(null);
  const setText = (locale: string, text: string) => onChange({ ...texts, [locale]: text });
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
  const [first, second, third] = placeholders;
  const others = placeholders.slice(MOST_BUTTONS);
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
      value={texts[locale] ?? ''}
      onChange={event => setText(locale, event.target.value)}
    />
  );
  return (
    <div className={styles.links}>
      <span>{t('channels.template')}</span>
      {textFor(DEFAULT, t('channels.template'))}
      <span className={styles.code}>{hint}</span>
      {placeholders.length > 0 && (
        <div className={styles.tokens}>
          <span className={styles.muted}>{t('channels.templateInsert')}</span>
          {placeholders.slice(0, MOST_BUTTONS).map(placeholder => (
            <Button
              key={placeholder}
              variant="outline"
              tone="neutral"
              size="sm"
              aria-label={t('channels.templateInsertOne', { code: codeOf(placeholder) })}
              onClick={() => insert(placeholder)}
            >
              <code>{placeholder}</code>
            </Button>
          ))}
          {others.length > 0 && (
            <ChoiceSelect
              label={t('channels.templateInsertOther')}
              value=""
              items={[
                { value: '', label: t('channels.templateInsertOther') },
                ...others.map(placeholder => ({ value: placeholder, label: codeOf(placeholder) }))
              ]}
              onChange={placeholder => placeholder !== '' && insert(placeholder)}
            />
          )}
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
  );
};
