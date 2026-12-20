import { t } from '../i18n/i18n';
import styles from './SharedWorkspaces.module.css';

/** The records a preview names, and how many more there are. */
export const RecordTitles = ({
  records,
  total
}: {
  records: readonly { id: string; title: string | null }[];
  total: number;
}) => (
  <ul className={styles.list}>
    {records.map(record => (
      <li key={record.id}>{record.title ?? record.id}</li>
    ))}
    {total > records.length && (
      <li>{t('workspacePublications.andMore', { count: total - records.length })}</li>
    )}
  </ul>
);
