import { t } from '../i18n/i18n';
import type { ModelChange, ModelImportReport } from '@hyllahq/api-types/modelTransferContract';
import type { ReactNode } from 'react';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@hyllahq/components/Table';
import styles from './ModelTransferPage.module.css';
import { bySection, SECTION_LABELS } from './modelTransferFormat';

const ACTION_LABELS = {
  get add() {
    return t('modelTransfer.added');
  },
  get change() {
    return t('modelTransfer.changed');
  },
  get remove() {
    return t('modelTransfer.onlyHere');
  }
};

/** What stands in the way of a change to the model, what it would lose and what it would do. */
export const ModelReport = ({
  report,
  problemsTitle,
  remove = false,
  renderDetails
}: {
  report: Pick<ModelImportReport, 'changes' | 'problems' | 'value_losses' | 'notes'>;
  problemsTitle: string;
  /** Whether what is only in this workspace is removed */
  remove?: boolean;
  /** More about a change, below what differs */
  renderDetails?: (change: ModelChange) => ReactNode;
}) => (
  <>
    {report.notes.map(note => (
      <p key={note} className={styles.muted}>
        {note}
      </p>
    ))}

    {report.problems.length > 0 && (
      <div role="alert">
        <h3 className={styles.error}>{problemsTitle}</h3>
        <ul className={styles.list}>
          {report.problems.map(problem => (
            <li key={`${problem.section}/${problem.key}/${problem.message}`}>
              {SECTION_LABELS[problem.section]} <code>{problem.key}</code>: {problem.message}
            </li>
          ))}
        </ul>
      </div>
    )}
    {report.value_losses.length > 0 && (
      <div>
        <h3>{t('modelTransfer.storedValuesThatCannotBe')}</h3>
        <ul className={styles.list}>
          {report.value_losses.map(loss => (
            <li key={`${loss.section}/${loss.key}`}>
              {SECTION_LABELS[loss.section]} <code>{loss.key}</code>: {loss.message}
            </li>
          ))}
        </ul>
      </div>
    )}

    {bySection(report.changes).map(([section, changes]) => (
      <div key={section} className={styles.group}>
        <h3>{SECTION_LABELS[section]}</h3>
        <Table size="sm" aria-label={SECTION_LABELS[section]}>
          <TableHeader>
            <TableRow>
              <TableHead>{t('common.change')}</TableHead>
              <TableHead>{t('common.name')}</TableHead>
              <TableHead>{t('common.details')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {changes.map(change => (
              <TableRow key={change.key}>
                <TableCell>
                  <span className={styles.action} data-action={change.action}>
                    {change.action === 'remove' && remove && !change.note
                      ? t('modelTransfer.removed2')
                      : ACTION_LABELS[change.action]}
                  </span>
                </TableCell>
                <TableCell>
                  {change.label} <code className={styles.muted}>{change.key}</code>
                </TableCell>
                <TableCell>
                  {[change.fields.join(', ').replaceAll('_', ' '), change.note]
                    .filter(Boolean)
                    .join('. ')}
                  {renderDetails?.(change)}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    ))}
  </>
);
