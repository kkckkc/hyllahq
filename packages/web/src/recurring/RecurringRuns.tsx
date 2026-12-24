import type { RecurringRun } from '@hyllahq/api-types/recurringContract';
import { Button } from '@hyllahq/components/Button';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@hyllahq/components/Table';
import { useInfiniteQuery } from '@tanstack/react-query';
import { errorMessage } from '../attributes/attributeQueries';
import { format, t } from '../i18n/i18n';
import { api } from '../lib/apiClient';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import styles from './Recurring.module.css';
import { recurringKey } from './recurringQueries';

const PAGE_SIZE = 10;

/** How a run ended, with the reason when nothing was made. */
export const runResult = ({ status, reason }: Pick<RecurringRun, 'status' | 'reason'>) =>
  [
    t(`recurring.status_${status}`),
    ...(reason === null ? [] : [t(`recurring.reason_${reason}`)])
  ].join(': ');

const count = (value: number | null) => (value === null ? '–' : format().number(value));

/** What came of each run, newest first. */
export const RecurringRuns = ({
  id,
  name,
  onOpenRelease
}: {
  id: string;
  name: string;
  onOpenRelease?: (release: string) => void;
}) => {
  const workspace = useWorkspaceId();
  const runs = useInfiniteQuery({
    queryKey: [...recurringKey(workspace), 'runs', id],
    initialPageParam: 0,
    queryFn: ({ pageParam }) =>
      api.recurring.runs({ workspace, id, offset: pageParam, limit: PAGE_SIZE }),
    getNextPageParam: (last, _pages, offset) =>
      offset + PAGE_SIZE < last.total ? offset + PAGE_SIZE : undefined,
    refetchInterval: 5000
  });
  const items = runs.data?.pages.flatMap(page => page.items) ?? [];
  if (runs.error) return <p role="alert">{errorMessage(runs.error)}</p>;
  if (runs.data && items.length === 0) {
    return <p className={styles.muted}>{t('recurring.noRuns')}</p>;
  }
  return (
    <div className={styles.runs}>
      <Table size="sm" aria-label={t('recurring.runsOf', { name })}>
        <TableHeader>
          <TableRow>
            <TableHead>{t('common.when')}</TableHead>
            <TableHead>{t('recurring.result')}</TableHead>
            <TableHead>{t('recurring.sent')}</TableHead>
            <TableHead>{t('recurring.heldBack')}</TableHead>
            <TableHead />
          </TableRow>
        </TableHeader>
        <TableBody>
          {items.map(run => (
            <TableRow key={run.id}>
              <TableCell>{format().dateTime(run.created_at)}</TableCell>
              <TableCell>{runResult(run)}</TableCell>
              <TableCell>{count(run.sent)}</TableCell>
              <TableCell>{count(run.held_back)}</TableCell>
              <TableCell>
                {run.version !== null && t('recurring.version', { number: run.version })}
                {run.release_id !== null && onOpenRelease && (
                  <Button size="sm" variant="ghost" onClick={() => onOpenRelease(run.release_id!)}>
                    {t('recurring.openRelease')}
                  </Button>
                )}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {runs.hasNextPage && (
        <Button
          size="sm"
          variant="ghost"
          disabled={runs.isFetchingNextPage}
          onClick={() => void runs.fetchNextPage()}
        >
          {t('recurring.moreRuns')}
        </Button>
      )}
    </div>
  );
};
