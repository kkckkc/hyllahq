import { t } from '../i18n/i18n';
import { useEffect, useState } from 'react';
import { CommandPalette } from './CommandPalette';
import styles from './SearchBar.module.css';

const isMac = /Mac|iPhone|iPad/.test(navigator.userAgent);

/** The search field at the top of every page, and the shortcut that opens the palette. */
export const SearchBar = () => {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      // On macOS Ctrl+K deletes to the end of the line, so only ⌘K is taken there
      const modifier = isMac ? event.metaKey : event.ctrlKey;
      if (!modifier || event.altKey || event.shiftKey || event.key.toLowerCase() !== 'k') return;
      event.preventDefault();
      setOpen(current => !current);
    };
    // Capturing, so that no field or grid on the page takes the shortcut first
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, []);

  return (
    <header className={styles.bar}>
      <button
        type="button"
        className={styles.field}
        aria-keyshortcuts={isMac ? t('search.metaK') : t('search.controlK')}
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        <svg
          aria-hidden="true"
          width="15"
          height="15"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.75"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <circle cx="11" cy="11" r="8" />
          <path d="m21 21-4.3-4.3" />
        </svg>
        <span className={styles.label}>{t('search.searchRecordsViewsSettingsOr')}</span>
        <kbd className={styles.key}>{isMac ? '⌘K' : t('search.ctrlK')}</kbd>
      </button>
      {open && <CommandPalette onClose={() => setOpen(false)} />}
    </header>
  );
};
