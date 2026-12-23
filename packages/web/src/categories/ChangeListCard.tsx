import type { ChangeListProblem, TaxonomyUpdate } from '@hyllahq/api-types/taxonomiesContract';
import { Button } from '@hyllahq/components/Button';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@hyllahq/components/Table';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useId, useRef } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { t } from '../i18n/i18n';
import { api } from '../lib/apiClient';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import styles from './CategoryTreesPage.module.css';

const REASONS: Record<ChangeListProblem['reason'], () => string> = {
  missing_id: () => t('categories.rowMissingId'),
  unknown_old_id: () => t('categories.rowUnknownOldId'),
  unknown_new_id: () => t('categories.rowUnknownNewId')
};

/** A list of the wrong versions can have a problem in every row. */
const SHOWN = 100;

const Problems = ({ problems }: { problems: ChangeListProblem[] }) => {
  const titleId = useId();
  return (
    <>
      <p id={titleId}>{t('categories.rowsNotMatched', { count: problems.length })}</p>
      <Table aria-labelledby={titleId}>
        <TableHeader>
          <TableRow>
            <TableHead>{t('categories.row')}</TableHead>
            <TableHead>{t('categories.oldId')}</TableHead>
            <TableHead>{t('categories.newId')}</TableHead>
            <TableHead>{t('categories.problem')}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {problems.slice(0, SHOWN).map(problem => (
            <TableRow key={`${problem.row}-${problem.reason}-${problem.new_id}`}>
              <TableCell>{problem.row}</TableCell>
              <TableCell>{problem.old_id || '—'}</TableCell>
              <TableCell>{problem.new_id || '—'}</TableCell>
              <TableCell>{REASONS[problem.reason]()}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {problems.length > SHOWN && (
        <p className={styles.muted}>{t('categories.firstRowsShown', { total: SHOWN })}</p>
      )}
    </>
  );
};

/** The channel's list of what became of the old ids, which makes splits and merges certain. */
export const ChangeListCard = ({
  update,
  onChanged
}: {
  update: TaxonomyUpdate;
  onChanged: () => void;
}) => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  const titleId = useId();
  const input = useRef<HTMLInputElement>(null);
  // Null removes the list
  const save = useMutation({
    mutationFn: (file: File | null) =>
      file
        ? api.taxonomyUpdates.setChangeList({ workspace, id: update.id, file })
        : api.taxonomyUpdates.removeChangeList({ workspace, id: update.id }),
    onSuccess: async () => {
      onChanged();
      await queryClient.invalidateQueries({ queryKey: ['taxonomyUpdates'] });
    }
  });
  const list = update.change_list;

  return (
    <section aria-labelledby={titleId}>
      <h2 id={titleId}>{t('categories.changeList')}</h2>
      <p className={styles.muted}>{t('categories.changeListHint')}</p>
      <div className={styles.inline}>
        <span role="status">
          {list && t('categories.changeListUsed', { file: list.file_name })}
        </span>
        <input
          ref={input}
          type="file"
          aria-label={t('categories.changeList')}
          accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          hidden
          onChange={event => {
            const file = event.target.files?.[0];
            // So that the same file can be chosen again
            event.target.value = '';
            if (file) save.mutate(file);
          }}
        />
        <Button
          variant="ghost"
          tone="neutral"
          disabled={save.isPending}
          onClick={() => input.current?.click()}
        >
          {list ? t('categories.replaceChangeList') : t('categories.uploadChangeList')}
        </Button>
        {list && (
          <Button
            variant="ghost"
            tone="neutral"
            disabled={save.isPending}
            onClick={() => save.mutate(null)}
          >
            {t('categories.removeChangeList')}
          </Button>
        )}
      </div>
      {save.error && <p role="alert">{errorMessage(save.error)}</p>}
      {list && list.problems.length > 0 && <Problems problems={list.problems} />}
    </section>
  );
};
