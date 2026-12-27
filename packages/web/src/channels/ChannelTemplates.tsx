import type { Locale } from '@hyllahq/api-types/localesContract';
import { Button } from '@hyllahq/components/Button';
import { Fieldset, FieldsetLegend } from '@hyllahq/components/Fieldset';
import { Input } from '@hyllahq/components/Input';
import { t } from '../i18n/i18n';
import { NO_LIMIT } from '../lib/templateLimitDraft';
import { TemplateLimitFields } from '../lib/TemplateLimitFields';
import { listsHint } from '../lib/templateProblem';
import { DEFAULT, type TemplateDraft } from './channelDraft';
import styles from './ChannelsPage.module.css';

export type TemplateRow = TemplateDraft & { id: string };

/** Fields of the channel that are composed from attribute values, such as a title. */
export const ChannelTemplates = ({
  rows,
  locales,
  onChange
}: {
  rows: TemplateRow[];
  /** The locales a template can be overridden in */
  locales: Locale[];
  onChange: (rows: TemplateRow[]) => void;
}) => {
  const change = (id: string, next: Partial<TemplateRow>) =>
    onChange(rows.map(row => (row.id === id ? { ...row, ...next } : row)));

  return (
    <Fieldset>
      <FieldsetLegend>{t('channels.templatedFields')}</FieldsetLegend>
      <div className={styles.links}>
        <span className={styles.muted}>
          {t('channels.templateHint', { example: '{brand} {name}[ - {color}]' })} {listsHint()}
        </span>
        {rows.map(row => {
          const textFor = (locale: string, label: string) => (
            <textarea
              aria-label={label}
              className={styles.template}
              rows={2}
              value={row.texts[locale] ?? ''}
              onChange={event =>
                change(row.id, { texts: { ...row.texts, [locale]: event.target.value } })
              }
            />
          );
          return (
            <div key={row.id} className={styles.links}>
              <div className={styles.link}>
                <Input
                  aria-label={t('channels.fieldNameInTheChannel')}
                  placeholder={t('channels.fieldName')}
                  value={row.target_field}
                  onChange={event => change(row.id, { target_field: event.target.value })}
                />
                <Button
                  type="button"
                  variant="ghost"
                  tone="neutral"
                  size="sm"
                  onClick={() => onChange(rows.filter(other => other.id !== row.id))}
                >
                  {t('common.remove')}
                </Button>
              </div>
              {textFor(DEFAULT, t('channels.template'))}
              {locales.map(locale => (
                <details key={locale.code} className={styles.settings}>
                  <summary>{t('channels.overrideFor', { locale: locale.label })}</summary>
                  {textFor(locale.code, t('channels.overrideFor', { locale: locale.label }))}
                </details>
              ))}
              <TemplateLimitFields
                limit={row.limit}
                onChange={limit => change(row.id, { limit })}
              />
            </div>
          );
        })}
        <div>
          <Button
            type="button"
            variant="ghost"
            tone="neutral"
            size="sm"
            onClick={() =>
              onChange([
                ...rows,
                { id: crypto.randomUUID(), target_field: '', texts: {}, limit: NO_LIMIT }
              ])
            }
          >
            {t('channels.addTemplate')}
          </Button>
        </div>
      </div>
    </Fieldset>
  );
};
