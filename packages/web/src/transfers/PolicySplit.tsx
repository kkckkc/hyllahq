import type { ColumnMapping } from '@hyllahq/api-types/transfersContract';
import { useMustPropose } from '../auth/workspaceAccess';
import { t } from '../i18n/i18n';
import { useMappableAttributes } from './MappingTable';
import { splitByPolicy } from './transferDraft';
import styles from './TransfersPage.module.css';

/**
 * Which columns of an import are written and which proposed, before it starts. Nothing where the
 * change policy lets the user write them all.
 */
export const PolicySplit = ({ columns }: { columns: readonly ColumnMapping[] }) => {
  const policy = useMustPropose();
  const { mappable } = useMappableAttributes();
  const { written, proposed, skipped } = splitByPolicy(columns, mappable, policy);
  if (proposed.length + skipped.length === 0) return null;
  return (
    <section aria-label={t('transfers.whatHappens')}>
      <dl className={styles.split}>
        {written.length > 0 && (
          <div>
            <dt>{t('transfers.columnsWritten')}</dt>
            <dd>{written.join(', ')}</dd>
          </div>
        )}
        {proposed.length > 0 && (
          <div>
            <dt>{t('transfers.columnsProposed')}</dt>
            <dd>{proposed.join(', ')}</dd>
          </div>
        )}
        {skipped.length > 0 && (
          <div>
            <dt>{t('transfers.columnsSkipped')}</dt>
            <dd>{skipped.join(', ')}</dd>
          </div>
        )}
      </dl>
      {policy.all && <p className={styles.muted}>{t('transfers.noNewRecords')}</p>}
    </section>
  );
};
