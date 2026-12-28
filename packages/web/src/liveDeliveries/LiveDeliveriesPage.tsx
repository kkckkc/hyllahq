import { Button } from '@hyllahq/components/Button';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@hyllahq/components/Table';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { format, t } from '../i18n/i18n';
import { recurrenceText } from '../recurring/recurrenceText';
import { PageHeader } from '../routes/PageHeader';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import styles from './LiveDeliveries.module.css';
import { LiveDeliveryDialog } from './LiveDeliveryDialog';
import { LiveDeliveryProducts } from './LiveDeliveryProducts';
import { liveDeliveriesQuery } from './liveDeliveryQueries';
import { liveDeliveryState, liveRunResult } from './liveDeliveryText';

/** Everything that keeps delivery targets up to date by itself. */
export const LiveDeliveriesPage = () => {
  const workspace = useWorkspaceId();
  const navigate = useNavigate();
  const deliveries = useQuery(liveDeliveriesQuery(workspace));
  const [adding, setAdding] = useState(false);
  return (
    <div className={styles.page}>
      <PageHeader
        eyebrow={t('common.dataInOut')}
        title={t('liveDeliveries.title')}
        subtitle={t('liveDeliveries.subtitle')}
      >
        <Button onClick={() => setAdding(true)}>{t('liveDeliveries.new')}</Button>
      </PageHeader>
      {deliveries.error && <p role="alert">{errorMessage(deliveries.error)}</p>}
      {deliveries.data?.length === 0 && <p className={styles.muted}>{t('liveDeliveries.none')}</p>}
      {(deliveries.data?.length ?? 0) > 0 && (
        <div className={styles.scroll}>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t('common.name')}</TableHead>
                <TableHead>{t('common.products')}</TableHead>
                <TableHead>{t('channels.publicationTargets')}</TableHead>
                <TableHead>{t('recurring.schedule')}</TableHead>
                <TableHead>{t('liveDeliveries.latestRun')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {deliveries.data?.map(delivery => (
                <TableRow key={delivery.id}>
                  <TableCell>
                    <Link
                      to="/$workspace/live-deliveries/$id"
                      params={{ workspace, id: delivery.id }}
                      className={styles.link}
                    >
                      {delivery.name}
                    </Link>
                  </TableCell>
                  <TableCell>
                    <LiveDeliveryProducts delivery={delivery} />
                  </TableCell>
                  <TableCell>
                    {delivery.targets
                      .map(target => `${target.channel_label}: ${target.name}`)
                      .join(', ') || t('common.none')}
                  </TableCell>
                  <TableCell>
                    {recurrenceText(delivery.recurrence)}
                    <div className={styles.muted}>{liveDeliveryState(delivery)}</div>
                  </TableCell>
                  <TableCell>
                    {delivery.latest_run ? (
                      <>
                        {liveRunResult(delivery.latest_run)}
                        <div className={styles.muted}>
                          {format().dateTime(delivery.latest_run.created_at)}
                        </div>
                      </>
                    ) : (
                      t('recurring.noRuns')
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      {adding && (
        <LiveDeliveryDialog
          onClose={() => setAdding(false)}
          onSaved={({ id }) =>
            void navigate({ to: '/$workspace/live-deliveries/$id', params: { workspace, id } })
          }
        />
      )}
    </div>
  );
};
