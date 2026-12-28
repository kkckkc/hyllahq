import { t } from '../i18n/i18n';
import type { Channel } from '@hyllahq/api-types/channelsContract';
import type { DeliveryRun, DeliveryTarget } from '@hyllahq/api-types/deliveriesContract';
import { Button } from '@hyllahq/components/Button';
import {
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle
} from '@hyllahq/components/Dialog';
import { DialogConfirm } from '@hyllahq/components/DialogButtons';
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
import { useCan } from '../auth/workspaceAccess';
import { LiveDeliveryLink } from '../liveDeliveries/LiveDeliveryLink';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import styles from './ChannelsPage.module.css';
import { DeliverReleaseDialog, ReleaseHistoryLabel } from './ReleaseDialogs';
import { METHOD_LABELS, DeliveryTargetDialog } from './DeliveryTargetDialog';
import { followsLabel, releaseProblem } from './deliveryFollows';
import { deliveryProblem, deliveryStatus } from './deliveryRunText';
import { deliveriesQuery, deliveryRunsQuery, useDeliveryMutations } from './deliveryQueries';
import { DeliveryRejections } from './DeliveryRejections';

const RunsTable = ({
  channel,
  target,
  canDownload
}: {
  channel: string;
  target: DeliveryTarget;
  canDownload: (run: DeliveryRun) => boolean;
}) => {
  const workspace = useWorkspaceId();
  const runs = useQuery(deliveryRunsQuery(workspace, channel, target.id));
  const { download } = useDeliveryMutations(workspace, channel);
  const list = runs.data ?? [];
  const [report, setReport] = useState<string | null>(null);
  if (report !== null) {
    return (
      <DeliveryRejections
        workspace={workspace}
        channel={channel}
        target={target.id}
        run={report}
        onBack={() => setReport(null)}
      />
    );
  }
  return (
    <DialogBody>
      {runs.error && <p role="alert">{errorMessage(runs.error)}</p>}
      {download.error && <p role="alert">{errorMessage(download.error)}</p>}
      {runs.data && list.length === 0 && (
        <p className={styles.muted}>{t('channels.noDeliveriesYet')}</p>
      )}
      {list.length > 0 && (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('common.status')}</TableHead>
              <TableHead>{t('channels.releaseSource')}</TableHead>
              <TableHead>{t('channels.deliveryStarted')}</TableHead>
              <TableHead>{t('channels.deliveryRecords')}</TableHead>
              <TableHead>{t('channels.deliveryDetails')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {list.map(run => (
              <TableRow key={run.id}>
                <TableCell>{deliveryStatus(run)}</TableCell>
                <TableCell>
                  {run.delist && t('channels.delistRun')}
                  {run.fast_path && t('channels.fastPath')}
                  {run.release_id === null ? null : (
                    <ReleaseHistoryLabel channel={channel} id={run.release_id} />
                  )}
                </TableCell>
                <TableCell>{new Date(run.started_at ?? run.created_at).toLocaleString()}</TableCell>
                <TableCell>{run.records}</TableCell>
                <TableCell>
                  {deliveryProblem(run)}
                  {run.rejected_records !== null && run.rejected_records > 0 && (
                    <Button
                      variant="ghost"
                      tone="neutral"
                      size="sm"
                      onClick={() => setReport(run.id)}
                    >
                      {t('channels.deliveryViewRejections', {
                        count: run.rejected_records
                      })}
                    </Button>
                  )}
                  {run.file_id !== null && canDownload(run) && (
                    <Button
                      variant="ghost"
                      tone="neutral"
                      size="sm"
                      onClick={() => download.mutate({ id: target.id, run: run.id })}
                    >
                      {t('channels.downloadDelivery')}
                    </Button>
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </DialogBody>
  );
};

/** The delivery targets of a channel, their last status and history, and Deliver now. */
export const DeliveryTargetsPanel = ({
  channel,
  onClose
}: {
  channel: Channel;
  onClose: () => void;
}) => {
  const workspace = useWorkspaceId();
  const canEdit = useCan('schema.edit');
  const canReadReleases = useCan('data.view');
  const targets = useQuery(deliveriesQuery(workspace, channel.code));
  const { run, remove, toggle, respond } = useDeliveryMutations(workspace, channel.code);
  const [editing, setEditing] = useState<{ target: DeliveryTarget | null } | null>(null);
  const [history, setHistory] = useState<DeliveryTarget | null>(null);
  const [releaseTarget, setReleaseTarget] = useState<DeliveryTarget | null>(null);
  const failure = targets.error ?? run.error ?? remove.error ?? toggle.error ?? respond.error;
  const list = targets.data ?? [];

  return (
    <Dialog open onOpenChange={open => !open && onClose()}>
      <DialogContent size="lg">
        <DialogHeader>
          <DialogTitle>{t('channels.deliveriesFor', { channel: channel.label })}</DialogTitle>
          <DialogDescription>{t('channels.deliveriesDescription')}</DialogDescription>
        </DialogHeader>
        <DialogBody>
          {channel.paused && <p>{t('channels.pausedCannotDeliver')}</p>}
          {failure && <p role="alert">{errorMessage(failure)}</p>}
          {targets.data && list.length === 0 && (
            <p className={styles.muted}>{t('channels.noDeliveryTargets')}</p>
          )}
          {list.length > 0 && (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('common.name')}</TableHead>
                  <TableHead>{t('channels.deliveryMethod')}</TableHead>
                  <TableHead>{t('channels.lastDelivery')}</TableHead>
                  <TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {list.map(target => (
                  <TableRow key={target.id}>
                    <TableCell>
                      {target.name}
                      {!target.enabled && (
                        <span className={styles.muted}> ({t('channels.deliveryDisabled')})</span>
                      )}
                      <div className={styles.muted}>
                        {followsLabel(target.follows)}
                        {target.follows === null && ` · ${t('channels.followsNeedsChoice')}`}
                      </div>
                      {target.live_delivery !== null && (
                        <div>
                          <LiveDeliveryLink delivery={target.live_delivery} />
                        </div>
                      )}
                    </TableCell>
                    <TableCell>
                      {METHOD_LABELS[target.method]} · {target.format.toUpperCase()}
                    </TableCell>
                    <TableCell>
                      {target.last_run === null ? (
                        <span className={styles.muted}>{t('channels.neverDelivered')}</span>
                      ) : (
                        <>
                          {deliveryStatus(target.last_run)}
                          <span className={styles.muted}> {deliveryProblem(target.last_run)}</span>
                        </>
                      )}
                      {target.fast_path !== null && (
                        <div className={styles.muted}>
                          {t('channels.fastPath')}:{' '}
                          {target.last_fast_run === null
                            ? t('channels.fastPathNoneYet')
                            : [
                                deliveryStatus(target.last_fast_run),
                                deliveryProblem(target.last_fast_run)
                              ]
                                .filter(Boolean)
                                .join(' ')}
                        </div>
                      )}
                    </TableCell>
                    <TableCell>
                      <span className={styles.actions}>
                        <Button
                          variant="ghost"
                          tone="neutral"
                          size="sm"
                          onClick={() => setHistory(target)}
                        >
                          {t('channels.deliveryHistory')}
                        </Button>
                        {canEdit && (
                          <>
                            {target.follows !== 'releases' && (
                              <Button
                                variant="ghost"
                                tone="neutral"
                                size="sm"
                                disabled={run.isPending || channel.paused !== null}
                                onClick={() => run.mutate({ id: target.id })}
                              >
                                {t('channels.deliverNow')}
                              </Button>
                            )}
                            {canReadReleases && releaseProblem(target) === null && (
                              <Button
                                variant="ghost"
                                tone="neutral"
                                size="sm"
                                disabled={channel.paused !== null}
                                onClick={() => setReleaseTarget(target)}
                              >
                                {t('channels.deliverRelease')}
                              </Button>
                            )}
                            {target.format === 'gdsn_xml' && (
                              <label className={styles.inline}>
                                {t('channels.gdsnUploadResponse')}
                                <input
                                  type="file"
                                  accept=".xml,application/xml,text/xml"
                                  disabled={respond.isPending}
                                  onChange={event => {
                                    const file = event.target.files?.[0];
                                    if (file) respond.mutate({ id: target.id, file });
                                    // The same file can be chosen again
                                    event.target.value = '';
                                  }}
                                />
                              </label>
                            )}
                            <Button
                              variant="ghost"
                              tone="neutral"
                              size="sm"
                              onClick={() =>
                                toggle.mutate({ id: target.id, enabled: !target.enabled })
                              }
                            >
                              {target.enabled ? t('channels.disable') : t('channels.enable')}
                            </Button>
                            <Button
                              variant="ghost"
                              tone="neutral"
                              size="sm"
                              onClick={() => setEditing({ target })}
                            >
                              {t('common.edit')}
                            </Button>
                            <Button
                              variant="ghost"
                              tone="danger"
                              size="sm"
                              onClick={() => remove.mutate(target.id)}
                            >
                              {t('common.delete')}
                            </Button>
                          </>
                        )}
                      </span>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
          {respond.data && (
            <p role="status">{t('channels.gdsnResponseRead', { ...respond.data })}</p>
          )}
          {canEdit && (
            <div>
              <Button size="sm" onClick={() => setEditing({ target: null })}>
                {t('channels.newDeliveryTarget')}
              </Button>
            </div>
          )}
        </DialogBody>
        <DialogActions>
          <DialogConfirm onClick={onClose}>{t('common.close')}</DialogConfirm>
        </DialogActions>
        {editing && (
          <DeliveryTargetDialog
            key={editing.target?.id ?? 'new'}
            channel={channel}
            target={editing.target}
            onClose={() => setEditing(null)}
          />
        )}
        {releaseTarget && (
          <DeliverReleaseDialog target={releaseTarget} onClose={() => setReleaseTarget(null)} />
        )}
        {history && (
          <Dialog open onOpenChange={open => !open && setHistory(null)}>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>{history.name}</DialogTitle>
              </DialogHeader>
              <RunsTable
                channel={channel.code}
                target={history}
                canDownload={run => run.can_download}
              />
              <DialogActions>
                <DialogConfirm onClick={() => setHistory(null)}>{t('common.close')}</DialogConfirm>
              </DialogActions>
            </DialogContent>
          </Dialog>
        )}
      </DialogContent>
    </Dialog>
  );
};
