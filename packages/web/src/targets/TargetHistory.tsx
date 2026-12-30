import type { DeliveryRun, DeliveryTarget } from '@hyllahq/api-types/deliveriesContract';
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
import overview from '../channels/ChannelOverview.module.css';
import { deliveryRunsQuery, useDeliveryMutations } from '../channels/deliveryQueries';
import { DeliveryRejections } from '../channels/DeliveryRejections';
import { deliveryKind, deliveryProblem, deliveryStatus } from '../channels/deliveryRunText';
import { ReleaseHistoryLabel } from '../channels/ReleaseDialogs';
import { format, t } from '../i18n/i18n';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import styles from './Targets.module.css';

/** The latest deliveries to a target, with what was rejected and the files that were made. */
export const TargetHistory = ({ target: { channel, id, name } }: { target: DeliveryTarget }) => {
  const workspace = useWorkspaceId();
  const runs = useQuery(deliveryRunsQuery(workspace, channel, id));
  const { download } = useDeliveryMutations(workspace, channel);
  const [report, setReport] = useState<DeliveryRun | null>(null);
  const close = () => setReport(null);
  return (
    <section aria-labelledby="target-history" className={overview.panel}>
      <h2 id="target-history">{t('channels.deliveryHistory')}</h2>
      {runs.error && <p role="alert">{errorMessage(runs.error)}</p>}
      {download.error && <p role="alert">{errorMessage(download.error)}</p>}
      {runs.data?.length === 0 && <p className={styles.muted}>{t('channels.noDeliveriesYet')}</p>}
      {runs.data && runs.data.length > 0 && (
        <div className={styles.scroll}>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t('common.status')}</TableHead>
                <TableHead>{t('channels.runKind')}</TableHead>
                <TableHead>{t('channels.deliveryStarted')}</TableHead>
                <TableHead>{t('channels.deliveryRecords')}</TableHead>
                <TableHead>{t('channels.deliveryDetails')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {runs.data.map(run => (
                <TableRow key={run.id}>
                  <TableCell>{deliveryStatus(run)}</TableCell>
                  <TableCell>
                    {deliveryKind(run)}
                    {run.release_id !== null && (
                      <>
                        {' · '}
                        <ReleaseHistoryLabel channel={channel} id={run.release_id} />
                      </>
                    )}
                  </TableCell>
                  <TableCell>{format().dateTime(run.started_at ?? run.created_at)}</TableCell>
                  <TableCell>{format().number(run.records)}</TableCell>
                  <TableCell>
                    {deliveryProblem(run)}
                    {run.rejected_records !== null && run.rejected_records > 0 && (
                      <Button
                        variant="ghost"
                        tone="neutral"
                        size="sm"
                        onClick={() => setReport(run)}
                      >
                        {t('channels.deliveryViewRejections', { count: run.rejected_records })}
                      </Button>
                    )}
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
