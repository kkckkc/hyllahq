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
import { ChannelLiveDeliveries } from '../liveDeliveries/ChannelLiveDeliveries';
import { ChannelReleases } from '../releases/ChannelReleases';
import { useRefreshReleases } from '../releases/releaseQueries';
import { PageHeader } from '../routes/PageHeader';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { ChannelAssetsDialog } from './ChannelAssetsDialog';
import { ChannelProblems, NarrowedTo } from './ChannelConditions';
import { ChannelDialog } from './ChannelDialog';
import { ChannelIssues } from './ChannelIssues';
import type { ChannelIssuesSearch } from './channelIssueQueries';
import styles from './ChannelOverview.module.css';
import { describeLevel, TREE_ROLE_LABELS } from './channelDraft';
import { describeTiming } from './channelOverview';
import { channelsQuery } from './channelQueries';
import { followsLabel } from './deliveryFollows';
import { deliveryStatus } from './deliveryRunText';
import { deliveriesQuery, useDeliveryMutations } from './deliveryQueries';
import { ChannelPauseNote } from './ChannelPauseNote';
import { ChannelRuns } from './ChannelRuns';
import { DeliveryTargetsPanel } from './DeliveryTargetsPanel';
import { PassportDialog } from './PassportDialog';
import { SignalAlertsDialog } from './SignalAlertsDialog';

type DialogName = 'edit' | 'deliveries' | 'assets' | 'passport' | 'alerts' | 'pause' | 'delete';

const SOURCE_LABELS = {
  catalog: () => t('channels.fromCatalog'),
  channel: () => t('channels.ofChannel')
};

/** One channel: how it is doing, what it publishes, where it is sent, and its settings. */
export const ChannelPage = ({
  code,
  search,
  onSearchChange
}: {
  code: string;
  search: ChannelIssuesSearch;
  onSearchChange: (search: ChannelIssuesSearch) => void;
}) => {
  const channels = useQuery(channelsQuery(useWorkspaceId()));
  const channel = channels.data?.find(candidate => candidate.code === code);
  if (channel) {
    return (
      <ChannelDetail key={code} channel={channel} search={search} onSearchChange={onSearchChange} />
    );
  }
  return (
    <div className={styles.page}>
      {channels.error && <p role="alert">{errorMessage(channels.error)}</p>}
      {channels.data && <p>{t('common.notFound')}</p>}
    </div>
  );
};

const ChannelDetail = ({
  channel,
  search,
  onSearchChange
}: {
  channel: Channel;
  search: ChannelIssuesSearch;
  onSearchChange: (search: ChannelIssuesSearch) => void;
}) => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const canView = useCanSomewhere('data.view');
  const canReadReleases = useCan('data.view');
  const canEdit = useCan('schema.edit');
  const [dialog, setDialog] = useState<DialogName | null>(null);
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
  const catalogLink =
    channel.catalog_code === null ? (
      catalogName
    ) : (
      <Link
        to="/$workspace/channels/catalogs/$catalog"
        params={{ workspace, catalog: channel.catalog_code }}
        className={styles.link}
      >
        {catalogName}
      </Link>
    );
  const mapped = channel.attribute_mappings.length + channel.templates.length;

  const remove = useMutation({
    mutationFn: () => api.channels.delete({ workspace, channel: channel.code }),
    onSuccess: async () => {
      await navigate({ to: '/$workspace/channels', params: { workspace } });
      await queryClient.invalidateQueries({ queryKey: ['channels'] });
    }
  });
  const refreshReleases = useRefreshReleases();
  const { deliverAll } = useDeliveryMutations(workspace, channel.code);
  const switchPause = useMutation({
    mutationFn: (command: 'pause' | 'resume') =>
      api.channels[command]({ workspace, channel: channel.code }),
    onMutate: () => deliverAll.reset(),
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: ['channels'] }),
        queryClient.invalidateQueries({ queryKey: ['deliveries', workspace] }),
        refreshReleases()
      ])
  });
  const failure =
    switchPause.error ??
    deliverAll.error ??
    locales.error ??
    catalogs.error ??
    trees.error ??
    health.error ??
    targets.error ??
    remove.error;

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
            <span>{catalogLink}</span>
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
        {canView && action('deliveries', t('channels.deliveries'))}
        {canEdit && (
          <Button
            variant="outline"
            tone="neutral"
            disabled={switchPause.isPending}
            onClick={() => (channel.paused ? switchPause.mutate('resume') : setDialog('pause'))}
          >
            {channel.paused ? t('channels.resume') : t('channels.pause')}
          </Button>
        )}
        {canEdit && (
          <Button
            variant="outline"
            tone="neutral"
            disabled={
              channel.paused !== null ||
              deliverAll.isPending ||
              !targets.data?.some(target => target.enabled)
            }
            onClick={() => deliverAll.mutate()}
          >
            {t('channels.deliverNow')}
          </Button>
        )}
        {canEdit && <Button onClick={() => setDialog('edit')}>{t('common.edit')}</Button>}
      </PageHeader>
      {failure && <p role="alert">{errorMessage(failure)}</p>}
      <ChannelPauseNote channel={channel}>
        {deliverAll.data && (
          <>
            <p className={styles.note}>
              {t('channels.deliverStarted', { count: deliverAll.data.started.length })}
            </p>
            {deliverAll.data.left_out.length > 0 && (
              <p className={styles.note}>
                {t('channels.deliverLeftOut', {
                  targets: deliverAll.data.left_out
                    .map(({ target, reason }) => `${target} (${t(`channels.leftOut_${reason}`)})`)
                    .join(', ')
                })}
              </p>
            )}
          </>
        )}
      </ChannelPauseNote>
      <ChannelProblems channel={channel} />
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
            <dd>
              {row.rejected === 0 ? (
                format().number(0)
              ) : (
                <Link
                  to="/$workspace/channels/$channel"
                  params={{ workspace, channel: channel.code }}
                  search={{ issue: 'rejected' }}
                  hash="channel-issues"
                  aria-label={t('channels.rejectedOpen', { count: row.rejected })}
                  className={styles.countLink}
                >
                  {format().number(row.rejected)}
                </Link>
              )}
            </dd>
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
        {canView && (
          <ChannelIssues
            channel={channel}
            search={search}
            onSearchChange={onSearchChange}
            onChannelSetup={() => setDialog('edit')}
          />
        )}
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
                            deliveryStatus(target.last_run),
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
        {canView && <ChannelRuns channel={channel.code} />}
        {canEdit && canReadReleases && <ChannelLiveDeliveries channel={channel.code} />}
        {canReadReleases && <ChannelReleases channel={channel.code} />}
        <section aria-labelledby="channel-scope" className={styles.panel}>
          <h2 id="channel-scope">{t('channels.scope')}</h2>
          <dl className={styles.facts}>
            <dt>{t('common.catalog')}</dt>
            <dd>
              {catalogLink}
              {channel.criteria && (
                <div className={styles.note}>
                  <NarrowedTo channel={channel} />
                </div>
              )}
            </dd>
            <dt>{t('common.languages')}</dt>
            <dd>
              {channel.locale_codes.length === 0
                ? t('common.none')
                : channel.locale_codes.map(locale => nameIn(localeList, locale)).join(', ')}
              {channel.catalog_code !== null && (
                <div className={styles.note}>{SOURCE_LABELS[channel.locales_from]()}</div>
              )}
            </dd>
            <dt>{t('channels.currencies')}</dt>
            <dd>
              {channel.currency_codes.length === 0
                ? t('channels.any')
                : channel.currency_codes.join(', ')}
              {channel.catalog_code !== null && (
                <div className={styles.note}>{SOURCE_LABELS[channel.currencies_from]()}</div>
              )}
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
      <AlertDialog open={dialog === 'pause'} onOpenChange={open => !open && close()}>
        <AlertDialogContent>
          <AlertDialogTitle>
            {t('channels.pauseTitle', { channel: channel.label })}
          </AlertDialogTitle>
          <AlertDialogDescription>{t('channels.pauseText')}</AlertDialogDescription>
          <AlertDialogActions>
            <AlertDialogClose render={<DialogCancel />}>{t('common.cancel')}</AlertDialogClose>
            <AlertDialogClose
              render={<DialogConfirm />}
              onClick={() => switchPause.mutate('pause')}
            >
              {t('channels.pause')}
            </AlertDialogClose>
          </AlertDialogActions>
        </AlertDialogContent>
      </AlertDialog>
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
