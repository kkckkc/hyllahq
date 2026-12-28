import type { DeliveryRun } from '@hyllahq/api-types/deliveriesContract';
import type { LiveRun } from '@hyllahq/api-types/liveDeliveriesContract';
import { Button } from '@hyllahq/components/Button';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@hyllahq/components/Dialog';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@hyllahq/components/Table';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { channelsQuery } from '../channels/channelQueries';
import { DeliveryRejections } from '../channels/DeliveryRejections';
import { deliveryProblem, deliveryStatus } from '../channels/deliveryRunText';
import { format, t } from '../i18n/i18n';
import { api } from '../lib/apiClient';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import styles from './LiveDeliveries.module.css';
import { liveDeliveriesKey } from './liveDeliveryQueries';
import { liveRunResult } from './liveDeliveryText';

const PAGE_SIZE = 10;

type Report = { channel: string; name: string; run: DeliveryRun };

const RunTargets = ({ run, onReport }: { run: LiveRun; onReport: (report: Report) => void }) => {
  const channels = useQuery(channelsQuery(useWorkspaceId()));
  return (
    <div className={styles.scroll}>
      <Table size="sm">
        <TableHeader>
          <TableRow>
            <TableHead>{t('common.channel')}</TableHead>
            <TableHead>{t('liveDeliveries.target')}</TableHead>
            <TableHead>{t('common.status')}</TableHead>
            <TableHead>{t('channels.deliveryRecords')}</TableHead>
            <TableHead>{t('channels.deliveryDetails')}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {run.targets.map(target => (
            <TableRow key={target.run.id}>
              <TableCell>
                {channels.data?.find(channel => channel.code === target.channel)?.label ??
                  target.channel}
              </TableCell>
              <TableCell>{target.name}</TableCell>
              <TableCell>{deliveryStatus(target.run)}</TableCell>
              <TableCell>{format().number(target.run.records)}</TableCell>
              <TableCell>
                {deliveryProblem(target.run)}
                {(target.run.rejected_records ?? 0) > 0 && (
                  <Button size="sm" variant="ghost" tone="neutral" onClick={() => onReport(target)}>
                    {t('channels.deliveryViewRejections', {
                      count: target.run.rejected_records ?? 0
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
};

/** What came of each run for each target, newest first. */
export const LiveDeliveryRuns = ({ id }: { id: string }) => {
  const workspace = useWorkspaceId();
  const [report, setReport] = useState<Report | null>(null);
  const runs = useInfiniteQuery({
    queryKey: [...liveDeliveriesKey(workspace), 'runs', id],
    initialPageParam: 0,
    queryFn: ({ pageParam }) =>
      api.liveDeliveries.runs({ workspace, id, offset: pageParam, limit: PAGE_SIZE }),
    getNextPageParam: (last, _pages, offset) =>
      offset + PAGE_SIZE < last.total ? offset + PAGE_SIZE : undefined,
    refetchInterval: 5000
  });
  // A run that started while they were read moves the others to the next page
  const items = [
    ...new Map(runs.data?.pages.flatMap(page => page.items).map(run => [run.id, run])).values()
  ];
  return (
    <section aria-labelledby="live-delivery-runs" className={styles.group}>
      <h2 id="live-delivery-runs">{t('recurring.runs')}</h2>
      {runs.error && <p role="alert">{errorMessage(runs.error)}</p>}
      {runs.data && items.length === 0 && <p className={styles.muted}>{t('recurring.noRuns')}</p>}
      <ul className={styles.runs}>
        {items.map((run, index) => (
          <li key={run.id} className={styles.run}>
            {run.targets.length === 0 ? (
              `${format().dateTime(run.created_at)} · ${liveRunResult(run)}`
            ) : (
              <details open={index === 0}>
                <summary>
                  {format().dateTime(run.created_at)} · {liveRunResult(run)}
                </summary>
                <RunTargets run={run} onReport={setReport} />
              </details>
            )}
          </li>
        ))}
      </ul>
      {runs.hasNextPage && (
        <div>
          <Button
            size="sm"
            variant="ghost"
            disabled={runs.isFetchingNextPage}
            onClick={() => void runs.fetchNextPage()}
          >
            {t('recurring.moreRuns')}
          </Button>
        </div>
      )}
      {report && (
        <Dialog open onOpenChange={open => !open && setReport(null)}>
          <DialogContent size="lg">
            <DialogHeader>
              <DialogTitle>{report.name}</DialogTitle>
            </DialogHeader>
            <DeliveryRejections
              workspace={workspace}
              channel={report.channel}
              target={report.run.target_id}
              run={report.run.id}
              onBack={() => setReport(null)}
            />
          </DialogContent>
        </Dialog>
      )}
    </section>
  );
};
