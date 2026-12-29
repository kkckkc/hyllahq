import type { Locale } from '@hyllahq/api-types/localesContract';
import { t } from '../i18n/i18n';
import styles from '../channels/ChannelsPage.module.css';

/** A checkbox for each locale that is enabled or chosen already. */
export const LocaleChecks = ({
  locales,
  selected,
  onChange
}: {
  locales: readonly Locale[];
  selected: readonly string[];
  onChange: (codes: string[]) => void;
}) => (
  <div className={styles.checks}>
    {locales.length === 0 && <span className={styles.muted}>{t('channels.addLocalesFirst')}</span>}
    {locales
      .filter(locale => locale.enabled || selected.includes(locale.code))
      .map(locale => (
        <label key={locale.code} className={styles.inline}>
          <input
            type="checkbox"
            checked={selected.includes(locale.code)}
            onChange={event =>
              onChange(
                event.target.checked
                  ? [...selected, locale.code]
                  : selected.filter(code => code !== locale.code)
              )
            }
          />
          {locale.label}
        </label>
      ))}
  </div>
);
