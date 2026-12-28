import type { LiveDelivery } from '@hyllahq/api-types/liveDeliveriesContract';
import { Button } from '@hyllahq/components/Button';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import overview from '../channels/ChannelOverview.module.css';
import { t } from '../i18n/i18n';
import { ConfirmDialog } from '../lib/ConfirmDialog';
import { recurrenceText } from '../recurring/recurrenceText';
import { PageHeader } from '../routes/PageHeader';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import styles from './LiveDeliveries.module.css';
import { LiveDeliveryDialog } from './LiveDeliveryDialog';
import { LiveDeliveryProducts } from './LiveDeliveryProducts';
import {
  liveDeliveryQuery,
  useDeleteLiveDelivery,
  useLiveDeliveryAction
} from './liveDeliveryQueries';
import { LiveDeliveryRuns } from './LiveDeliveryRuns';
import { liveDeliveryState } from './liveDeliveryText';

export const LiveDeliveryPage = ({ id }: { id: string }) => {
  const delivery = useQuery(liveDeliveryQuery(useWorkspaceId(), id));
  if (delivery.data) return <LiveDeliveryDetail delivery={delivery.data} />;
  return (
    <div className={styles.page}>
      {delivery.error && <p role="alert">{errorMessage(delivery.error)}</p>}
    </div>
  );
};

const LiveDeliveryDetail = ({ delivery }: { delivery: LiveDelivery }) => {
  const workspace = useWorkspaceId();
  const navigate = useNavigate();
  const [open, setOpen] = useState<'edit' | 'delete' | null>(null);
  const { id, name, owner, paused, pause_reason, selection, targets, latest_run } = delivery;
  const action = useLiveDeliveryAction(id);
  const remove = useDeleteLiveDelivery(id, () =>
    navigate({ to: '/$workspace/live-deliveries', params: { workspace } })
  );
  const button = (what: 'pause' | 'resume' | 'run', label: string) => (
    <Button
      variant="outline"
      tone="neutral"
      disabled={action.isPending || (what === 'run' && latest_run?.status === 'running')}
      onClick={() => action.mutate(what)}
    >
      {label}
    </Button>
  );
  return (
    <div className={styles.page}>
      <PageHeader
        eyebrow={
          <nav aria-label={t('catalog.breadcrumb')} className={overview.breadcrumb}>
            <Link to="/$workspace/live-deliveries" params={{ workspace }}>
              {t('liveDeliveries.title')}
            </Link>
          </nav>
        }
        title={name}
        subtitle={[recurrenceText(delivery.recurrence), liveDeliveryState(delivery)]
          .filter(Boolean)
          .join(' · ')}
      >
        <Button
          variant="ghost"
          tone="danger"
          onClick={() => {
            remove.reset();
            setOpen('delete');
          }}
        >
          {t('common.delete')}
        </Button>
        {button('run', t('recurring.runNow'))}
        {paused ? button('resume', t('recurring.resume')) : button('pause', t('recurring.pause'))}
        <Button onClick={() => setOpen('edit')}>{t('common.edit')}</Button>
      </PageHeader>
      {action.error && (
        <p className={styles.error} role="alert">
          {errorMessage(action.error)}
        </p>
      )}
      {pause_reason === 'owner_access' && (
        <p className={styles.error}>{t('recurring.pausedOwner', { owner: owner.name })}</p>
      )}
      {pause_reason === 'no_targets' && (
        <p className={styles.error}>{t('liveDeliveries.pausedNoTargets')}</p>
      )}
      <section aria-label={t('common.settings')} className={styles.settings}>
        <dl className={overview.facts}>
          <dt>{t('common.products')}</dt>
          <dd>
            <LiveDeliveryProducts delivery={delivery} />
          </dd>
          <dt>{t('liveDeliveries.targets')}</dt>
          <dd>
            {targets.length === 0 ? (
              t('common.none')
            ) : (
              <ul className={styles.runs}>
                {targets.map(target => (
                  <li key={target.id}>
                    <Link
                      to="/$workspace/channels/$channel"
                      params={{ workspace, channel: target.channel }}
                      search={{}}
                      className={styles.link}
                    >
                      {target.channel_label}
                    </Link>
                    {[
                      '',
                      target.name,
                      ...(target.locale === '' ? [] : [target.locale]),
                      ...(target.enabled ? [] : [t('channels.deliveryDisabled')])
                    ].join(' · ')}
                  </li>
                ))}
              </ul>
            )}
          </dd>
          {selection !== null && (
            <>
              <dt>{t('liveDeliveries.unmatched')}</dt>
              <dd>
                {t(
                  delivery.when_unmatched === 'remove'
                    ? 'liveDeliveries.removeText'
                    : 'liveDeliveries.keepText'
                )}
              </dd>
            </>
          )}
          <dt>{t('liveDeliveries.owner')}</dt>
          <dd>{owner.name}</dd>
        </dl>
      </section>
      <LiveDeliveryRuns id={id} />
      {open === 'edit' && (
        <LiveDeliveryDialog
          delivery={delivery}
          onSaved={() => setOpen(null)}
          onClose={() => setOpen(null)}
        />
      )}
      <ConfirmDialog
        open={open === 'delete'}
        title={t('common.delete2', { deleting: name })}
        description={t('liveDeliveries.deleteHelp')}
        error={remove.error ? errorMessage(remove.error) : undefined}
        pending={remove.isPending}
        confirmLabel={t('common.delete')}
        onConfirm={() => remove.mutate()}
        onClose={() => setOpen(null)}
      />
    </div>
  );
};
