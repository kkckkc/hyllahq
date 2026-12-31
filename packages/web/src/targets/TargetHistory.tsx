import type { DeliveryRun, DeliveryTarget } from '@hyllahq/api-types/deliveriesContract';
import { Button } from '@hyllahq/components/Button';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@hyllahq/components/Dialog';
import { SegmentedControl } from '@hyllahq/components/SegmentedControl';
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
import overview from '../channels/ChannelOverview.module.css';
import { deliveryRunsQuery, useDeliveryMutations } from '../channels/deliveryQueries';
import { DeliveryRejections } from '../channels/DeliveryRejections';
import { deliveryKind, deliveryRecords } from '../channels/deliveryRunText';
import { ReleaseHistoryLabel } from '../channels/ReleaseDialogs';
import { RunResult } from '../channels/RunResult';
import { format, t } from '../i18n/i18n';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import styles from './Targets.module.css';

/** The latest deliveries to a target, with what was rejected and the files that were made. */
export const TargetHistory = ({ target: { channel, id, name } }: { target: DeliveryTarget }) => {
  const workspace = useWorkspaceId();
  const runs = useQuery(deliveryRunsQuery(workspace, channel, id));
  const { download } = useDeliveryMutations(workspace, channel);
  const [report, setReport] = useState<DeliveryRun | null>(null);
  const [shown, setShown] = useState<'all' | 'failed'>('all');
  const listed = (runs.data ?? []).filter(run => shown === 'all' || run.status === 'failed');
  const close = () => setReport(null);
  return (
    <section aria-labelledby="target-history" className={overview.panel}>
      <div className={overview.blockHead}>
        <h2 id="target-history">{t('channels.deliveryHistory')}</h2>
        <SegmentedControl
          label={t('targets.historyShown')}
          options={[
            { value: 'all', label: t('common.all') },
            { value: 'failed', label: t('targets.historyFailed') }
          ]}
          value={shown}
          onValueChange={setShown}
        />
      </div>
      {runs.error && <p role="alert">{errorMessage(runs.error)}</p>}
      {download.error && <p role="alert">{errorMessage(download.error)}</p>}
      {runs.data?.length === 0 && <p className={styles.muted}>{t('channels.noDeliveriesYet')}</p>}
      {runs.data && runs.data.length > 0 && listed.length === 0 && (
        <p className={styles.muted}>{t('targets.historyNoFailed')}</p>
      )}
      {listed.length > 0 && (
        <div className={overview.flush}>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t('channels.runWhen')}</TableHead>
                <TableHead>{t('channels.runWhat')}</TableHead>
                <TableHead align="end">{t('channels.deliveryRecords')}</TableHead>
                <TableHead>{t('channels.runResult')}</TableHead>
                <TableHead>
                  <span className={styles.visuallyHidden}>{t('channels.downloadDelivery')}</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {listed.map(run => (
                <TableRow key={run.id}>
                  <TableCell>{format().dateTime(run.started_at ?? run.created_at)}</TableCell>
                  <TableCell>
                    {deliveryKind(run)}
                    {run.release_id !== null && (
                      <>
                        {' · '}
                        <ReleaseHistoryLabel channel={channel} id={run.release_id} />
                      </>
                    )}
                  </TableCell>
                  <TableCell align="end">{deliveryRecords(run)}</TableCell>
                  <TableCell>
                    <RunResult run={run} onRejections={() => setReport(run)} />
                  </TableCell>
                  <TableCell align="end">
                    {run.file_id !== null && run.can_download && (
                      <Button
                        variant="ghost"
                        tone="neutral"
                        size="sm"
                        onClick={() => download.mutate({ id, run: run.id })}
                      >
                        {t('channels.downloadDelivery')}
                      </Button>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      {report && (
        <Dialog open onOpenChange={open => !open && close()}>
          <DialogContent size="lg">
            <DialogHeader>
              <DialogTitle>{name}</DialogTitle>
            </DialogHeader>
            <DeliveryRejections
              workspace={workspace}
              channel={channel}
              target={id}
              run={report.id}
              onBack={close}
            />
          </DialogContent>
        </Dialog>
      )}
    </section>
  );
};
