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
import { MoreIcon, TrashIcon } from '@hyllahq/components/icons';
import {
  Menu,
  MenuCheckboxItem,
  MenuContent,
  MenuItem,
  MenuSeparator,
  MenuTrigger
} from '@hyllahq/components/Menu';
import { Tab, Tabs, TabsList, TabsPanel } from '@hyllahq/components/Tabs';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { useEffect, useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { useCan, useCanSomewhere } from '../auth/workspaceAccess';
import { catalogSizesQuery, catalogsQuery } from '../catalogs/catalogQueries';
import { validShare } from '../home/homeFormat';
import { homeChannelsQuery } from '../home/homeQueries';
import { format, t } from '../i18n/i18n';
import { ago } from '../lib/ago';
import { api } from '../lib/apiClient';
import { rememberSearch } from '../lib/lastSearch';
import { ChannelReleases } from '../releases/ChannelReleases';
import { useRefreshReleases } from '../releases/releaseQueries';
import { MenuText } from '../lib/MenuText';
import { Pill } from '../lib/Pill';
import { PageHeader } from '../routes/PageHeader';
import { ChannelTargets } from '../targets/ChannelTargets';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { ChannelBreadcrumb } from './ChannelBreadcrumb';
import { ChannelProblems } from './ChannelConditions';
import { ChannelContent } from './ChannelContent';
import { ChannelIssues } from './ChannelIssues';
import { ChannelNameDialog } from './ChannelNameDialog';
import {
  channelPageKey,
  type ChannelPageSearch,
  CHANNEL_TABS,
  type ChannelTab
} from './channelPageSearch';
import styles from './ChannelOverview.module.css';
import { channelsQuery } from './channelQueries';
import { deliveriesQuery } from './deliveryQueries';
import { ChannelPauseNote } from './ChannelPauseNote';
import { ChannelRuns } from './ChannelRuns';
import { ChannelSetupSteps } from './ChannelSetupSteps';
import { useChannelWatch } from './channelWatch';
import { SignalAlertsDialog } from './SignalAlertsDialog';

type DialogName = 'name' | 'alerts' | 'delete';

const TAB_LABELS: Record<ChannelTab, () => string> = {
  overview: () => t('channels.tabOverview'),
  products: () => t('channels.tabProducts'),
  targets: () => t('channels.publicationTargets')
};

/** One channel: how it is doing, what it publishes, where it is sent, and its settings. */
export const ChannelPage = ({
  code,
  search,
  onSearchChange
}: {
  code: string;
  search: ChannelPageSearch;
  onSearchChange: (search: ChannelPageSearch) => void;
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
  search: ChannelPageSearch;
  onSearchChange: (search: ChannelPageSearch) => void;
}) => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const canView = useCanSomewhere('data.view');
  const canReadReleases = useCan('data.view');
  const canEdit = useCan('schema.edit');
  const watch = useChannelWatch(workspace, channel.code, canReadReleases);
  // For the breadcrumb of the pages under the channel. An export that was shown is not taken up again
  const kept = JSON.stringify({ ...search, export: undefined });
  useEffect(
    () => rememberSearch(channelPageKey(workspace, channel.code), JSON.parse(kept)),
    [workspace, channel.code, kept]
  );
  const [dialog, setDialog] = useState<DialogName | null>(null);
  const close = () => setDialog(null);

  const health = useQuery({ ...homeChannelsQuery(workspace), enabled: canView });
  const targets = useQuery({ ...deliveriesQuery(workspace, channel.code), enabled: canView });
  const row = health.data?.find(candidate => candidate.channel === channel.code);
  const share = row && validShare(row);
  const catalogs = useQuery(catalogsQuery(workspace));
  const sizes = useQuery({ ...catalogSizesQuery(workspace), enabled: canView });
  const { catalog_code: catalogCode } = channel;
  const catalogName =
    catalogCode === null
      ? t('catalog.globalCatalog')
      : (catalogs.data?.find(one => one.code === catalogCode)?.label ?? catalogCode);
  const inCatalog =
    catalogCode === null
      ? sizes.data?.records
      : sizes.data?.catalogs.find(size => size.catalog === catalogCode)?.records;
  const scopeText = [
    ...(inCatalog === undefined
      ? []
      : [t('channels.ofRecordsIn', { count: inCatalog, catalog: catalogName })]),
    ...(channel.criteria === null ? [] : [t('channels.narrowedShort')])
  ].join(' · ');

  const remove = useMutation({
    mutationFn: () => api.channels.delete({ workspace, channel: channel.code }),
    onSuccess: async () => {
      await navigate({ to: '/$workspace/channels', params: { workspace } });
      await queryClient.invalidateQueries({ queryKey: ['channels'] });
    }
  });
  const refreshReleases = useRefreshReleases();
  // Pausing is left to the API, but whoever finds a paused channel here has to get it going again
  const resume = useMutation({
    mutationFn: () => api.channels.resume({ workspace, channel: channel.code }),
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: ['channels'] }),
        queryClient.invalidateQueries({ queryKey: ['deliveries', workspace] }),
        refreshReleases()
      ])
  });
  const failure = resume.error ?? watch.error ?? health.error ?? targets.error ?? remove.error;

  const tab = search.tab ?? 'overview';
  // What is asked of the report is kept while another tab is shown
  const showTab = (next: ChannelTab) => {
    const { tab: _, ...rest } = search;
    onSearchChange(next === 'overview' ? rest : { ...rest, tab: next });
  };

  return (
    <div className={styles.page}>
      <ChannelBreadcrumb channel={channel} />
      <PageHeader
        eyebrow={t('common.channel')}
        title={channel.label}
        subtitle={<code>{channel.code}</code>}
      >
        {watch.watching && <Pill tone="info">{t('channels.watching')}</Pill>}
        {(canEdit || watch.watching !== undefined) && (
          <Menu>
            <MenuTrigger
              render={
                <Button
                  variant="outline"
                  tone="neutral"
                  aria-label={t('channels.moreActions', { channel: channel.label })}
                />
              }
            >
              <MoreIcon />
            </MenuTrigger>
            <MenuContent align="end">
              {watch.watching !== undefined && (
                <MenuCheckboxItem
                  checked={watch.watching}
                  disabled={watch.change.isPending}
                  onCheckedChange={watching => watch.change.mutate(watching)}
                >
                  <MenuText text={t('channels.watch')} hint={t('channels.watchHint')} />
                </MenuCheckboxItem>
              )}
              {canEdit && (
                <>
                  <MenuItem onClick={() => setDialog('name')}>{t('channels.rename')}</MenuItem>
                  <MenuItem onClick={() => setDialog('alerts')}>
                    <MenuText text={t('channels.alerts')} hint={t('channels.alertsHint')} />
                  </MenuItem>
                  <MenuSeparator />
                  <MenuItem
                    tone="danger"
                    icon={<TrashIcon />}
                    onClick={() => {
                      remove.reset();
                      setDialog('delete');
                    }}
                  >
                    {t('channels.deleteChannel')}
                  </MenuItem>
                </>
              )}
            </MenuContent>
          </Menu>
        )}
      </PageHeader>
      {failure && <p role="alert">{errorMessage(failure)}</p>}
      <ChannelPauseNote
        channel={channel}
        resuming={resume.isPending}
        onResume={canEdit ? () => resume.mutate() : undefined}
      />
      <ChannelProblems channel={channel} />
      <Tabs
        value={tab}
        onValueChange={value => showTab(CHANNEL_TABS.find(one => one === value) ?? 'overview')}
      >
        <TabsList aria-label={channel.label} activateOnFocus={false}>
          {CHANNEL_TABS.filter(one => one !== 'targets' || canView).map(one => (
            <Tab key={one} value={one}>
              {TAB_LABELS[one]()}
              {one === 'targets' && targets.data && (
                <span className={styles.tabCount}>{format().number(targets.data.length)}</span>
              )}
            </Tab>
          ))}
        </TabsList>
        <TabsPanel value="overview" className={styles.tab}>
          {canEdit && targets.data?.length === 0 && (
            <ChannelSetupSteps
              channel={channel}
              records={row?.records}
              onFields={() => showTab('products')}
            />
          )}
          {row && (
            <dl className={styles.tiles}>
              <div className={styles.tile}>
                <dt>{t('channels.inScope')}</dt>
                <dd>{format().number(row.records)}</dd>
                <dd>{scopeText}</dd>
              </div>
              <div className={styles.tile}>
                <dt>{t('channels.valid')}</dt>
                <dd>{share === null ? '—' : format().number(row.valid)}</dd>
                <dd>
                  {share === null
                    ? t('channels.validNothing')
                    : t('channels.validShare', { share: `${share}%` })}
                </dd>
              </div>
              <div className={styles.tile}>
                <dt>{t('channels.rejected')}</dt>
                <dd data-attention={row.rejected > 0 || undefined}>
                  {row.rejected === 0 ? (
                    format().number(0)
                  ) : (
                    <Link
                      to="/$workspace/channels/$channel"
                      params={{ workspace, channel: channel.code }}
                      search={{ issue: 'rejected', view: 'records' }}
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
                <dd data-attention={row.last_delivery?.status === 'failed' || undefined}>
                  {row.last_delivery === null ? (
                    '—'
                  ) : (
                    <Link
                      to="/$workspace/channels/$channel"
                      params={{ workspace, channel: channel.code }}
                      search={{ ...search, tab: 'targets' }}
                      className={styles.countLink}
                    >
                      {row.last_delivery.status === 'failed'
                        ? t('channels.deliveryFailed')
                        : ago(row.last_delivery.finished_at)}
                    </Link>
                  )}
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
          {canView && (
            <ChannelIssues
              channel={channel}
              search={search}
              onSearchChange={next =>
                onSearchChange(search.tab ? { ...next, tab: search.tab } : next)
              }
              onChannelSetup={() => showTab('products')}
            />
          )}
        </TabsPanel>
        <TabsPanel value="products" className={styles.tab}>
          <ChannelContent
            channel={channel}
            records={row?.records}
            inCatalog={inCatalog}
            targets={targets.data}
          />
        </TabsPanel>
        <TabsPanel value="targets" className={styles.tab}>
          <div className={styles.pairs}>
            {canView && <ChannelRuns channel={channel.code} />}
            {canReadReleases && (
              <ChannelReleases channel={channel.code} targets={targets.data ?? []} />
            )}
          </div>
          {targets.data && <ChannelTargets channel={channel} targets={targets.data} />}
        </TabsPanel>
      </Tabs>
      {dialog === 'name' && <ChannelNameDialog channel={channel} onClose={close} />}
      {dialog === 'alerts' && <SignalAlertsDialog channel={channel} onClose={close} />}
      <AlertDialog open={dialog === 'delete'} onOpenChange={open => !open && close()}>
        <AlertDialogContent>
          <AlertDialogTitle>{t('common.delete2', { deleting: channel.label })}</AlertDialogTitle>
          <AlertDialogDescription>
            {t('channels.deleteText', { count: targets.data?.length ?? 0 })}
          </AlertDialogDescription>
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
