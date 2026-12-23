import type { HistoryChange } from '@hyllahq/api-types/historyContract';
import { Button } from '@hyllahq/components/Button';
import { t } from '../i18n/i18n';
import { describeChange, type Names } from './historyChanges';
import styles from './HistoryPanel.module.css';

export const HISTORY_GROUPS: {
  key: string;
  kinds: HistoryChange['kind'][];
  title: () => string;
}[] = [
  { key: 'record', kinds: ['field'], title: () => t('common.record') },
  { key: 'values', kinds: ['value'], title: () => t('common.values') },
  {
    key: 'classification',
    kinds: ['catalog', 'category', 'category_override', 'relation'],
    title: () => t('catalog.classification')
  },
  {
    key: 'identifiers',
    kinds: ['identifier'],
    title: () => t('catalog.identifiers')
  },
  {
    key: 'assets',
    kinds: ['asset', 'asset_hidden', 'asset_alt'],
    title: () => t('common.assets')
  },
  { key: 'conflicts', kinds: ['conflict'], title: () => t('common.conflicts') }
];

/** What differs between two states of a record, by kind, each with a way back to its old value. */
export const ChangeGroups = ({
  changes,
  filtered,
  names,
  canRestore,
  onRestore
}: {
  changes: HistoryChange[];
  /** Whether a filter may have left changes out */
  filtered: boolean;
  names: Names;
  canRestore: (change: HistoryChange) => boolean;
  onRestore: (change: HistoryChange) => void;
}) => {
  if (changes.length === 0) {
    return (
      <p className={styles.nothing}>
        {filtered ? t('catalog.noChangesMatch') : t('catalog.nothingDiffers')}
      </p>
    );
  }
  return (
    <>
      {HISTORY_GROUPS.map(group => {
        const lines = changes
          .filter(change => group.kinds.includes(change.kind))
          .map(change => ({
            key: `${change.kind}:${change.target_key}`,
            change,
            line: describeChange(change, names)
          }));
        if (lines.length === 0) return null;
        return (
          <section key={group.key} className={styles.group} aria-label={group.title()}>
            <div className={styles.groupHead}>
              <h3 className={styles.groupTitle}>{group.title()}</h3>
              <span className={styles.muted}>
                {t('catalog.changeCount', { count: lines.length })}
              </span>
            </div>
            <ul className={styles.changes}>
              {lines.map(({ key, change, line }) => (
                <li key={key} className={styles.change}>
                  <span className={styles.label}>{line.label}</span>
                  <span className={styles.diff}>
                    <span className={styles.old} data-empty={line.before === undefined}>
                      <span aria-hidden="true">− </span>
                      {line.before ?? t('catalog.emptyValue')}
                    </span>
                    <span className={styles.new} data-empty={line.after === undefined}>
                      <span aria-hidden="true">+ </span>
                      {line.after ?? t('catalog.emptyValue')}
                    </span>
                  </span>
                  {canRestore(change) && (
                    <Button
                      variant="ghost"
                      tone="neutral"
                      size="sm"
                      className={styles.restoreOld}
                      aria-label={t('catalog.restoreOldValueOf', { label: line.label })}
                      onClick={() => onRestore(change)}
                    >
                      {t('catalog.restoreOldValue')}
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </>
  );
};
