import type { ChannelRun } from '@hyllahq/api-types/deliveriesContract';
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
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { format, t } from '../i18n/i18n';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import styles from './ChannelOverview.module.css';
import { channelRunsQuery } from './deliveryQueries';
import { DeliveryRejections } from './DeliveryRejections';
import { deliveryKind, deliveryProblem, deliveryStatus } from './deliveryRunText';
import { Pagination } from './Pagination';

/** Few, as the targets are listed below them. */
const LATEST = 5;

/** What was sent to all targets of a channel, of every kind, newest first. */
export const ChannelRuns = ({ channel }: { channel: string }) => {
  const workspace = useWorkspaceId();
  const [offset, setOffset] = useState(0);
  const [report, setReport] = useState<ChannelRun | null>(null);
  const runs = useQuery(channelRunsQuery(workspace, channel, offset, LATEST));
  const close = () => setReport(null);
  return (
    <section aria-labelledby="channel-runs" className={styles.panel} data-wide="true">
      <h2 id="channel-runs">{t('channels.recentRuns')}</h2>
      {runs.error && <p role="alert">{errorMessage(runs.error)}</p>}
      {runs.data?.total === 0 && <p className={styles.note}>{t('channels.noDeliveriesYet')}</p>}
      {runs.data && runs.data.items.length > 0 && (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('channels.runTarget')}</TableHead>
              <TableHead>{t('channels.runKind')}</TableHead>
              <TableHead>{t('common.status')}</TableHead>
              <TableHead>{t('channels.deliveryRecords')}</TableHead>
              <TableHead>{t('channels.deliveryStarted')}</TableHead>
              <TableHead>{t('channels.deliveryDetails')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {runs.data.items.map(run => (
              <TableRow key={run.id}>
                <TableCell>{run.target}</TableCell>
                <TableCell>{deliveryKind(run)}</TableCell>
                <TableCell>{deliveryStatus(run)}</TableCell>
                <TableCell>{format().number(run.records)}</TableCell>
                <TableCell className={styles.time}>
                  {format().dateTime(run.started_at ?? run.created_at)}
                </TableCell>
                <TableCell>
                  {deliveryProblem(run)}
                  {run.rejected_records !== null && run.rejected_records > 0 && (
                    <Button variant="ghost" tone="neutral" size="sm" onClick={() => setReport(run)}>
                      {t('channels.deliveryViewRejections', { count: run.rejected_records })}
                    </Button>
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      {runs.data && runs.data.total > LATEST && (
        <Pagination offset={offset} total={runs.data.total} size={LATEST} onChange={setOffset} />
      )}
      {report && (
        <Dialog open onOpenChange={open => !open && close()}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>{report.target}</DialogTitle>
            </DialogHeader>
            <DeliveryRejections
              workspace={workspace}
              channel={channel}
              target={report.target_id}
              run={report.id}
              onBack={close}
            />
          </DialogContent>
        </Dialog>
      )}
    </section>
  );
};
