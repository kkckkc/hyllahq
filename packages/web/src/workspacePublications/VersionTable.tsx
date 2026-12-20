import type { PublicationVersion } from '@hyllahq/api-types/workspacePublicationsContract';
import { Button } from '@hyllahq/components/Button';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@hyllahq/components/Table';
import { format, t } from '../i18n/i18n';
import { applyStatusLabel, versionStatusLabel } from './publicationFormat';
import styles from './SharedWorkspaces.module.css';

const count = (value: number | null) => (value === null ? '' : format().number(value));

/** The versions of a publication, with how each fared in both workspaces. */
export const VersionTable = ({
  versions,
  appliedLabel,
  onShowErrors
}: {
  versions: readonly PublicationVersion[];
  appliedLabel: string;
  onShowErrors?: (version: PublicationVersion) => void;
}) =>
  versions.length === 0 ? (
    <p className={styles.muted}>{t('workspacePublications.noVersions')}</p>
  ) : (
    <div className={styles.table}>
      <Table size="sm" aria-label={t('workspacePublications.versions')}>
        <TableHeader>
          <TableRow>
            <TableHead>{t('workspacePublications.versionStatus')}</TableHead>
            <TableHead>{t('common.when')}</TableHead>
            <TableHead>{t('common.records')}</TableHead>
            <TableHead>{t('workspacePublications.referenced')}</TableHead>
            <TableHead>{t('workspacePublications.assets')}</TableHead>
            <TableHead>{t('common.status')}</TableHead>
            <TableHead>{appliedLabel}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {versions.map(version => (
            <TableRow key={version.number}>
              <TableCell>{version.number}</TableCell>
              <TableCell>{format().dateTime(version.created_at)}</TableCell>
              <TableCell>{count(version.selected_records)}</TableCell>
              <TableCell>{count(version.referenced_records)}</TableCell>
              <TableCell>{count(version.asset_count)}</TableCell>
              <TableCell>
                {versionStatusLabel(version)}
                {version.error && <p className={styles.error}>{version.error}</p>}
                {version.notes.length > 0 && (
                  <details>
                    <summary>{t('workspacePublications.leftOut')}</summary>
                    <ul className={styles.list}>
                      {version.notes.map(note => (
                        <li key={note}>{note}</li>
                      ))}
                    </ul>
                  </details>
                )}
              </TableCell>
              <TableCell>
                {applyStatusLabel(version)}
                {version.apply.error && <p className={styles.error}>{version.apply.error}</p>}
                {onShowErrors && version.apply.failed_records > 0 && (
                  <Button
                    size="sm"
                    variant="ghost"
                    tone="danger"
                    onClick={() => onShowErrors(version)}
                  >
                    {t('workspacePublications.failedRecords', {
                      count: version.apply.failed_records
                    })}
                  </Button>
                )}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
