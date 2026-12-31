import type { ChannelRun } from '@hyllahq/api-types/deliveriesContract';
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
import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { format, t } from '../i18n/i18n';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import styles from './ChannelOverview.module.css';
import { channelRunsQuery } from './deliveryQueries';
import { DeliveryRejections } from './DeliveryRejections';
import { deliveryKind, deliveryRecords } from './deliveryRunText';
import { ReleaseHistoryLabel } from './ReleaseDialogs';
import { RunResult } from './RunResult';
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
    <section aria-labelledby="channel-runs" className={styles.panel}>
      <div className={styles.blockHead}>
        <h2 id="channel-runs">{t('channels.recentRuns')}</h2>
        <Link to="/$workspace/deliveries" params={{ workspace }} className={styles.textLink}>
          {t('channels.allDeliveries')}
        </Link>
      </div>
      {runs.error && <p role="alert">{errorMessage(runs.error)}</p>}
      {runs.data?.total === 0 && <p className={styles.note}>{t('channels.noDeliveriesYet')}</p>}
      {runs.data && runs.data.items.length > 0 && (
        <div className={styles.flush}>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t('channels.runWhen')}</TableHead>
                <TableHead>{t('channels.runTarget')}</TableHead>
                <TableHead>{t('channels.runWhat')}</TableHead>
                <TableHead align="end">{t('channels.deliveryRecords')}</TableHead>
                <TableHead>{t('channels.runResult')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {runs.data.items.map(run => (
                <TableRow key={run.id}>
                  <TableCell className={styles.time}>
                    {format().dateTime(run.started_at ?? run.created_at)}
                  </TableCell>
                  <TableCell>
                    <Link
                      to="/$workspace/channels/$channel/targets/$id"
                      params={{ workspace, channel, id: run.target_id }}
                      className={styles.textLink}
                    >
                      {run.target}
                    </Link>
                  </TableCell>
                  <TableCell>
                    {run.release_id === null ? (
                      deliveryKind(run)
                    ) : (
                      <ReleaseHistoryLabel channel={channel} id={run.release_id} />
                    )}
                  </TableCell>
                  <TableCell align="end">{deliveryRecords(run)}</TableCell>
                  <TableCell>
                    <RunResult run={run} onRejections={() => setReport(run)} />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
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
