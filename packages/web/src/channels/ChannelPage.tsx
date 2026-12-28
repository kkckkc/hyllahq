import type { Channel } from '@hyllahq/api-types/channelsContract';
import {
  AlertDialog,
  AlertDialogActions,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle
} from '@hyllahq/components/AlertDialog';
import { Button } from '@hyllahq/components/Button';
import { DialogCancel, DialogConfirm } from '@hyllahq/components/DialogButtons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { useCan, useCanSomewhere } from '../auth/workspaceAccess';
import { catalogsQuery } from '../catalogs/catalogQueries';
import { categoryTreesQuery } from '../categories/categoryQueries';
import { validShare } from '../home/homeFormat';
import { homeChannelsQuery } from '../home/homeQueries';
import { format, t } from '../i18n/i18n';
import { ago } from '../lib/ago';
import { api } from '../lib/apiClient';
import { localesQuery } from '../locales/localeQueries';
import { PageHeader } from '../routes/PageHeader';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { ChannelAssetsDialog } from './ChannelAssetsDialog';
import { ChannelDialog } from './ChannelDialog';
import styles from './ChannelOverview.module.css';
import { describeLevel, TREE_ROLE_LABELS } from './channelDraft';
import { describeTiming } from './channelOverview';
import { channelsQuery } from './channelQueries';
import { followsLabel } from './deliveryFollows';
import { deliveriesQuery } from './deliveryQueries';
import { DELIVERY_STATUS_LABELS, DeliveryTargetsPanel } from './DeliveryTargetsPanel';
import { PassportDialog } from './PassportDialog';
import { ReleasesDialog } from './ReleaseDialogs';
import { SignalAlertsDialog } from './SignalAlertsDialog';

type DialogName = 'edit' | 'deliveries' | 'releases' | 'assets' | 'passport' | 'alerts' | 'delete';

/** What a link to the page opens: a release, or what is released on a schedule. */
export type ChannelSearch = { release?: string; recurring?: true };

/** One channel: how it is doing, what it publishes, where it is sent, and its settings. */
export const ChannelPage = ({ code, search }: { code: string; search: ChannelSearch }) => {
  const channels = useQuery(channelsQuery(useWorkspaceId()));
  const channel = channels.data?.find(candidate => candidate.code === code);
  if (channel) {
    // A link to another release opens it afresh
    return (
      <ChannelDetail
        key={`${code}:${search.release ?? ''}:${search.recurring ?? ''}`}
        channel={channel}
        search={search}
      />
    );
  }
  return (
    <div className={styles.page}>
      {channels.error && <p role="alert">{errorMessage(channels.error)}</p>}
      {channels.data && <p>{t('common.notFound')}</p>}
    </div>
  );
};

const ChannelDetail = ({ channel, search }: { channel: Channel; search: ChannelSearch }) => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const canView = useCanSomewhere('data.view');
  const canReadReleases = useCan('data.view');
  const canEdit = useCan('schema.edit');
  const linked = search.release !== undefined || search.recurring === true;
  const [dialog, setDialog] = useState<DialogName | null>(linked ? 'releases' : null);
  const close = () => setDialog(null);

  const locales = useQuery(localesQuery(workspace));
  const catalogs = useQuery(catalogsQuery(workspace));
  const trees = useQuery(categoryTreesQuery(workspace));
  const health = useQuery({ ...homeChannelsQuery(workspace), enabled: canView });
  const targets = useQuery({ ...deliveriesQuery(workspace, channel.code), enabled: canView });
  const row = health.data?.find(candidate => candidate.channel === channel.code);
  const share = row && validShare(row);
  const localeList = locales.data ?? [];
  const nameIn = (list: readonly { code: string; label: string }[] | undefined, code: string) =>
    list?.find(candidate => candidate.code === code)?.label ?? code;
  const catalogName =
    channel.catalog_code === null
      ? t('catalog.globalCatalog')
      : nameIn(catalogs.data, channel.catalog_code);
  const mapped = channel.attribute_mappings.length + channel.templates.length;

  const remove = useMutation({
    mutationFn: () => api.channels.delete({ workspace, channel: channel.code }),
    onSuccess: async () => {
      await navigate({ to: '/$workspace/channels', params: { workspace } });
      await queryClient.invalidateQueries({ queryKey: ['channels'] });
    }
  });
  const failure =
    locales.error ?? catalogs.error ?? trees.error ?? health.error ?? targets.error ?? remove.error;

  const action = (name: DialogName, label: string) => (
    <Button variant="outline" tone="neutral" onClick={() => setDialog(name)}>
      {label}
    </Button>
  );

  return (
    <div className={styles.page}>
      <PageHeader
        eyebrow={
          <nav aria-label={t('catalog.breadcrumb')} className={styles.breadcrumb}>
            <Link to="/$workspace/channels" params={{ workspace }}>
              {t('common.catalogsChannels')}
            </Link>
            <span aria-hidden="true">/</span>
            <span>{catalogName}</span>
          </nav>
        }
        title={channel.label}
        subtitle={<code>{channel.code}</code>}
      >
        {canEdit && (
          <Button
            variant="ghost"
            tone="danger"
            onClick={() => {
              remove.reset();
              setDialog('delete');
            }}
          >
            {t('common.delete')}
          </Button>
        )}
        {canEdit && action('alerts', t('signals.alertsAction'))}
        {canEdit && action('passport', t('channels.passport'))}
        {canEdit && action('assets', t('common.assets'))}
        {canReadReleases && action('releases', t('channels.releases'))}
        {canView && action('deliveries', t('channels.deliveries'))}
        {canEdit && <Button onClick={() => setDialog('edit')}>{t('common.edit')}</Button>}
      </PageHeader>
      {failure && <p role="alert">{errorMessage(failure)}</p>}
      {row && (
        <dl className={styles.tiles}>
          <div className={styles.tile}>
            <dt>{t('channels.inScope')}</dt>
            <dd>{format().number(row.records)}</dd>
            <dd>{t('channels.inScopeHint')}</dd>
          </div>
          <div className={styles.tile}>
            <dt>{t('channels.valid')}</dt>
            <dd>{share === null ? '—' : `${share}%`}</dd>
            <dd>{t('channels.validHint', { count: row.valid })}</dd>
          </div>
          <div className={styles.tile}>
            <dt>{t('channels.rejected')}</dt>
            <dd>{format().number(row.rejected)}</dd>
            <dd>{t('channels.rejectedHint')}</dd>
          </div>
          <div className={styles.tile}>
            <dt>{t('channels.lastDelivery')}</dt>
            <dd>
              {row.last_delivery === null
                ? '—'
                : row.last_delivery.status === 'failed'
                  ? t('channels.deliveryFailed')
                  : ago(row.last_delivery.finished_at)}
            </dd>
            <dd>
              {row.last_delivery === null
                ? t('channels.neverDelivered')
                : row.last_delivery.status === 'failed'
                  ? `${row.last_delivery.target} · ${ago(row.last_delivery.finished_at)}`
                  : row.last_delivery.target}
            </dd>
          </div>
        </dl>
      )}
      <div className={styles.columns}>
        {targets.data && (
          <section aria-labelledby="channel-targets" className={styles.panel} data-wide="true">
            <h2 id="channel-targets">{t('channels.publicationTargets')}</h2>
            {targets.data.length === 0 ? (
              <p className={styles.note}>{t('channels.noDeliveryTargets')}</p>
            ) : (
              <ul className={styles.targets}>
                {targets.data.map(target => (
                  <li key={target.id}>
                    <span>{target.name}</span>
                    <span>
                      {followsLabel(target.follows)}
                      {target.follows === null && ` · ${t('channels.followsNeedsChoice')}`}
                    </span>
                    <span>
                      {target.enabled ? describeTiming(target) : t('channels.deliveryDisabled')}
                    </span>
                    <span>
                      {target.last_run === null
                        ? t('channels.neverDelivered')
                        : [
                            DELIVERY_STATUS_LABELS[target.last_run.status],
                            ...(target.last_run.finished_at === null
                              ? []
                              : [ago(target.last_run.finished_at)])
                          ].join(' · ')}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}
        <section aria-labelledby="channel-scope" className={styles.panel}>
          <h2 id="channel-scope">{t('channels.scope')}</h2>
          <dl className={styles.facts}>
            <dt>{t('common.catalog')}</dt>
            <dd>{catalogName}</dd>
            <dt>{t('common.languages')}</dt>
            <dd>
              {channel.locale_codes.length === 0
                ? t('common.none')
                : channel.locale_codes.map(locale => nameIn(localeList, locale)).join(', ')}
            </dd>
            <dt>{t('channels.currencies')}</dt>
            <dd>
              {channel.currency_codes.length === 0
                ? t('channels.any')
                : channel.currency_codes.join(', ')}
            </dd>
            <dt>{t('common.categoryTrees')}</dt>
            <dd>
              {channel.category_trees.length === 0
                ? t('common.none')
                : channel.category_trees
                    .map(
                      link =>
                        `${nameIn(trees.data, link.tree_code)} (${TREE_ROLE_LABELS[link.role]})`
                    )
                    .join(', ')}
            </dd>
            <dt>{t('channels.mappedFields')}</dt>
            <dd>{mapped === 0 ? t('common.none') : format().number(mapped)}</dd>
            <dt>{t('channels.publishes')}</dt>
            <dd>{describeLevel(channel.syndication_level)}</dd>
          </dl>
        </section>
      </div>
      {dialog === 'edit' && locales.data && catalogs.data && trees.data && (
        <ChannelDialog
          channel={channel}
          locales={locales.data}
          catalogs={catalogs.data}
          trees={trees.data}
          onClose={close}
        />
      )}
      {dialog === 'assets' && <ChannelAssetsDialog channel={channel} onClose={close} />}
      {dialog === 'passport' && <PassportDialog channel={channel} onClose={close} />}
      {dialog === 'alerts' && <SignalAlertsDialog channel={channel} onClose={close} />}
      {dialog === 'deliveries' && <DeliveryTargetsPanel channel={channel} onClose={close} />}
      {dialog === 'releases' && canReadReleases && (
        <ReleasesDialog
          channel={channel}
          initialRelease={search.release}
          initialRecurring={search.recurring}
          onClose={() => {
            close();
            if (linked) {
              void navigate({
                to: '/$workspace/channels/$channel',
                params: { workspace, channel: channel.code },
                search: {},
                replace: true
              });
            }
          }}
        />
      )}
      <AlertDialog open={dialog === 'delete'} onOpenChange={open => !open && close()}>
        <AlertDialogContent>
          <AlertDialogTitle>{t('common.delete2', { deleting: channel.label })}</AlertDialogTitle>
          <AlertDialogDescription>{t('channels.aChannelThatARequirement')}</AlertDialogDescription>
          <AlertDialogActions>
            <AlertDialogClose render={<DialogCancel />}>{t('common.cancel')}</AlertDialogClose>
            <AlertDialogClose
              render={<DialogConfirm destructive />}
              onClick={() => remove.mutate()}
            >
              {t('common.delete')}
            </AlertDialogClose>
          </AlertDialogActions>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
};
