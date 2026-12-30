import type { Channel } from '@hyllahq/api-types/channelsContract';
import type { DeliveryTarget } from '@hyllahq/api-types/deliveriesContract';
import { Button } from '@hyllahq/components/Button';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { useCan } from '../auth/workspaceAccess';
import overview from '../channels/ChannelOverview.module.css';
import { ChannelBreadcrumb } from '../channels/ChannelBreadcrumb';
import { deliveriesQuery, useDeliveryMutations } from '../channels/deliveryQueries';
import { deliveryProblem, deliveryStatus } from '../channels/deliveryRunText';
import { DeliverReleaseDialog } from '../channels/ReleaseDialogs';
import { t } from '../i18n/i18n';
import { PageHeader } from '../routes/PageHeader';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { ChannelOf } from './ChannelOf';
import { FORMAT_NAMES, METHOD_LABELS } from './deliveryLabels';
import { DeleteTargetDialog } from './DeleteTargetDialog';
import { DestinationFields } from './DestinationFields';
import { FileFields } from './FileFields';
import { TargetHistory } from './TargetHistory';
import styles from './Targets.module.css';
import { TargetUpdates } from './TargetUpdates';
import { targetDeliveries } from './targetActions';
import { isPaused, lastResult, targetState } from './targetText';
import { UpdatesFields } from './UpdatesFields';
import { useTargetDraft } from './useTargetDraft';

/** Everything that can be set of a target, saved together. */
const TargetForm = ({
  channel,
  target,
  onSaved
}: {
  channel: Channel;
  target: DeliveryTarget;
  onSaved: () => void;
}) => {
  const draft = useTargetDraft({ channel, target });
  const { save, updates } = draft;
  return (
    <form
      aria-label={t('common.settings')}
      className={styles.form}
      onSubmit={event => {
        event.preventDefault();
        if (!updates.incomplete) save.mutate(undefined, { onSuccess: onSaved });
      }}
    >
      <section aria-labelledby="target-destination" className={overview.panel}>
        <h2 id="target-destination">{t('targets.destination')}</h2>
        <DestinationFields draft={draft} />
      </section>
      <section aria-labelledby="target-updates" className={overview.panel}>
        <h2 id="target-updates">{t('targets.updates')}</h2>
        <UpdatesFields
          target={target}
          format={draft.format}
          draft={updates}
          rollback={draft.rollback}
          onRollbackChange={draft.setRollback}
        />
      </section>
      <section aria-labelledby="target-file" className={overview.panel}>
        <h2 id="target-file">{t('targets.file')}</h2>
        <FileFields draft={draft} />
      </section>
      {save.error && (
        <p className={styles.error} role="alert">
          {errorMessage(save.error)}
        </p>
      )}
      {updates.incomplete && <p className={styles.muted}>{t('targets.incomplete')}</p>}
      <div>
        <Button type="submit" disabled={save.isPending || updates.incomplete}>
          {t('common.save')}
        </Button>
      </div>
    </form>
  );
};

const TargetDetail = ({ channel, target }: { channel: Channel; target: DeliveryTarget }) => {
  const workspace = useWorkspaceId();
  const navigate = useNavigate();
  const canEdit = useCan('schema.edit');
  const canReadReleases = useCan('data.view');
  const [open, setOpen] = useState<'delete' | 'release' | null>(null);
  // Saved, the form starts over from what the server has, without the credentials entered
  const [version, setVersion] = useState(0);
  const { run, toggle, respond } = useDeliveryMutations(workspace, channel.code);
  const { id, live, last_run, last_fast_run } = target;
  const params = { workspace, channel: channel.code };
  const paused = isPaused(target);
  const failure = run.error ?? toggle.error ?? respond.error;
  const deliveries = targetDeliveries(channel, target);
  return (
    <>
      <ChannelBreadcrumb channel={channel} page={target.name} />
      <PageHeader
        eyebrow={t('targets.deliveryTarget')}
        title={target.name}
        subtitle={
          <>
            <TargetUpdates target={target} />
            {[targetState(target), lastResult(target)]
              .filter(Boolean)
              .map(text => ` · ${text}`)
              .join('')}
          </>
        }
      >
        {canEdit && (
          <>
            <Button variant="ghost" tone="danger" onClick={() => setOpen('delete')}>
              {t('common.delete')}
            </Button>
            <Button
              variant="outline"
              tone="neutral"
              onClick={() =>
                void navigate({
                  to: '/$workspace/channels/$channel/targets/new',
                  params,
                  search: { copy: id }
                })
              }
            >
              {t('common.copy')}
            </Button>
            <Button
              variant="outline"
              tone="neutral"
              disabled={toggle.isPending}
              onClick={() => toggle.mutate({ id, enabled: paused })}
            >
              {t(paused ? 'recurring.resume' : 'recurring.pause')}
            </Button>
            {canReadReleases && deliveries.release.available && (
              <Button
                variant="outline"
                tone="neutral"
                disabled={!deliveries.release.ready}
                onClick={() => setOpen('release')}
              >
                {t('channels.deliverRelease')}
              </Button>
            )}
            {deliveries.live.available && (
              <Button
                variant="outline"
                tone="neutral"
                disabled={run.isPending || !deliveries.live.ready}
                onClick={() => run.mutate({ id })}
              >
                {t('channels.deliverNow')}
              </Button>
            )}
          </>
        )}
      </PageHeader>
      {failure && <p role="alert">{errorMessage(failure)}</p>}
      {channel.paused && <p>{t('channels.pausedCannotDeliver')}</p>}
      {live?.pause_reason === 'owner_access' && (
        <p className={styles.error}>
          {live.settings === null
            ? t('channels.deliveryReason_owner_access')
            : t('recurring.pausedOwner', { owner: live.settings.owner.name })}
        </p>
      )}
      {last_run !== null && deliveryProblem(last_run) !== null && (
        <p>{deliveryProblem(last_run)}</p>
      )}
      {target.fast_path !== null && (
        <p className={styles.muted}>
          {t('channels.fastPath')}:{' '}
          {last_fast_run === null
            ? t('channels.fastPathNoneYet')
            : [deliveryStatus(last_fast_run), deliveryProblem(last_fast_run)]
                .filter(Boolean)
                .join(' ')}
        </p>
      )}
      {canEdit ? (
        <TargetForm
          key={version}
          channel={channel}
          target={target}
          onSaved={() => setVersion(version + 1)}
        />
      ) : (
        <section aria-labelledby="target-destination" className={overview.panel}>
          <h2 id="target-destination">{t('targets.destination')}</h2>
          <dl className={overview.facts}>
            <dt>{t('channels.deliveryMethod')}</dt>
            <dd>{METHOD_LABELS[target.method]()}</dd>
            <dt>{t('common.format')}</dt>
            <dd>{FORMAT_NAMES[target.format]()}</dd>
            <dt>{t('common.languages')}</dt>
            <dd>{target.locale === '' ? t('targets.noLanguage') : target.locale}</dd>
          </dl>
        </section>
      )}
      {canEdit && target.format === 'gdsn_xml' && (
        <div className={overview.panel}>
          <label className={styles.target}>
            {t('channels.gdsnUploadResponse')}
            <input
              type="file"
              accept=".xml,application/xml,text/xml"
              disabled={respond.isPending}
              onChange={event => {
                const file = event.target.files?.[0];
                if (file) respond.mutate({ id, file });
                // The same file can be chosen again
                event.target.value = '';
              }}
            />
          </label>
          {respond.data && (
            <p role="status">{t('channels.gdsnResponseRead', { ...respond.data })}</p>
          )}
        </div>
      )}
      <TargetHistory target={target} />
      {open === 'release' && <DeliverReleaseDialog target={target} onClose={() => setOpen(null)} />}
      {open === 'delete' && (
        <DeleteTargetDialog
          target={target}
          onClose={() => setOpen(null)}
          onDeleted={() =>
            void navigate({
              to: '/$workspace/channels/$channel',
              params,
              search: { tab: 'targets' }
            })
          }
        />
      )}
    </>
  );
};

const TargetOf = ({ channel, id }: { channel: Channel; id: string }) => {
  const targets = useQuery(deliveriesQuery(useWorkspaceId(), channel.code));
  const target = targets.data?.find(one => one.id === id);
  if (target) return <TargetDetail channel={channel} target={target} />;
  return (
    <>
      {targets.error && <p role="alert">{errorMessage(targets.error)}</p>}
      {targets.data && <p>{t('common.notFound')}</p>}
    </>
  );
};

/** One delivery target: where it is, how it is updated, what it is sent, and how that went. */
export const TargetPage = ({ channel: code, id }: { channel: string; id: string }) => (
  <ChannelOf code={code}>{channel => <TargetOf channel={channel} id={id} />}</ChannelOf>
);
