import { t } from '../i18n/i18n';
import styles from './LocaleBadges.module.css';

/**
 * A badge for each locale that shows whether it has a text. With `onSelect` they are buttons that
 * choose the locale.
 */
export const LocaleBadges = ({
  codes,
  has,
  current,
  changed,
  disabled = false,
  onSelect,
  onShowAll,
  testId
}: {
  codes: readonly string[];
  has: (code: string) => boolean;
  current: string;
  /** Which locales have a text that is not saved yet */
  changed?: (code: string) => boolean;
  disabled?: boolean;
  onSelect?: (code: string) => void;
  /** Adds a badge that opens the texts in every locale; needs `onSelect` */
  onShowAll?: () => void;
  testId?: string;
}) => {
  const badges = codes.map(code => {
    const filled = has(code);
    const state = { 'data-has': filled, 'data-current': code === current };
    const text = `${code} ${filled ? '✓' : '–'}`;
    const title = filled
      ? t('assets.hasLocale', { locale: code })
      : t('assets.missingInLocale', { locale: code });
    if (!onSelect) {
      return (
        <span key={code} className={styles.badge} {...state} title={title}>
          {text}
        </span>
      );
    }
    const unsaved = changed?.(code) ?? false;
    return (
      <button
        key={code}
        type="button"
        className={styles.badge}
        {...state}
        aria-pressed={code === current}
        aria-label={unsaved ? t('locales.withUnsavedChange', { language: title }) : title}
        title={title}
        disabled={disabled}
        onClick={() => onSelect(code)}
      >
        {text}
        {unsaved && <span className={styles.unsaved} aria-hidden="true" />}
      </button>
    );
  });
  return onSelect ? (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset would be a group of form fields
    <div
      role="group"
      className={styles.badges}
      aria-label={t('common.languages')}
      data-testid={testId}
    >
      {badges}
      {onShowAll && (
        <button
          type="button"
          className={styles.badge}
          aria-label={t('locales.allLanguages')}
          aria-haspopup="dialog"
          title={t('locales.allLanguages')}
          disabled={disabled}
          onClick={onShowAll}
        >
          …
        </button>
      )}
    </div>
  ) : (
    <div className={styles.badges} data-testid={testId}>
      {badges}
    </div>
  );
};
