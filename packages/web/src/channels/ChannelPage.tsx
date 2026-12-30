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
  MenuTrigger
} from '@hyllahq/components/Menu';
import { Tab, Tabs, TabsList, TabsPanel } from '@hyllahq/components/Tabs';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { useEffect, useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { useCan, useCanSomewhere } from '../auth/workspaceAccess';
import { catalogsQuery } from '../catalogs/catalogQueries';
import { categoryTreesQuery } from '../categories/categoryQueries';
import { validShare } from '../home/homeFormat';
import { homeChannelsQuery } from '../home/homeQueries';
import { format, t } from '../i18n/i18n';
import { ago } from '../lib/ago';
import { api } from '../lib/apiClient';
import { rememberSearch } from '../lib/lastSearch';
import { localesQuery } from '../locales/localeQueries';
import { ChannelReleases } from '../releases/ChannelReleases';
import { useRefreshReleases } from '../releases/releaseQueries';
import { PageHeader } from '../routes/PageHeader';
import { TargetsTable } from '../targets/TargetsTable';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { ChannelAssetsDialog } from './ChannelAssetsDialog';
import { ChannelBreadcrumb } from './ChannelBreadcrumb';
import { ChannelProblems, NarrowedTo } from './ChannelConditions';
import { ChannelDialog } from './ChannelDialog';
import { ChannelIssues } from './ChannelIssues';
import {
  channelPageKey,
  type ChannelPageSearch,
  CHANNEL_TABS,
  type ChannelTab
} from './channelPageSearch';
import styles from './ChannelOverview.module.css';
import { describeLevel, TREE_ROLE_LABELS } from './channelDraft';
import { channelsQuery } from './channelQueries';
import { deliveriesQuery } from './deliveryQueries';
import { ChannelPauseNote } from './ChannelPauseNote';
import { ChannelRequirements } from './ChannelRequirements';
import { ChannelRuns } from './ChannelRuns';
import { useChannelWatch } from './channelWatch';
import { PassportDialog } from './PassportDialog';
import { SignalAlertsDialog } from './SignalAlertsDialog';

type DialogName = 'edit' | 'assets' | 'passport' | 'alerts' | 'delete';

const TAB_LABELS: Record<ChannelTab, () => string> = {
  overview: () => t('channels.tabOverview'),
  products: () => t('channels.tabProducts'),
  targets: () => t('channels.publicationTargets')
};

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
  const failure =
    resume.error ??
    watch.error ??
    locales.error ??
    catalogs.error ??
    trees.error ??
    health.error ??
    targets.error ??
    remove.error;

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
        {canEdit && channel.paused && (
          <Button
            variant="outline"
            tone="neutral"
            disabled={resume.isPending}
            onClick={() => resume.mutate()}
          >
            {t('channels.resume')}
          </Button>
        )}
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
                  aria-labelledby="channel-watch"
                  aria-describedby="channel-watch-hint"
                >
                  <span className={styles.watch}>
                    <span id="channel-watch">{t('channels.watch')}</span>
                    <span id="channel-watch-hint" className={styles.note}>
                      {t('channels.watchHint')}
                    </span>
                  </span>
                </MenuCheckboxItem>
              )}
              {canEdit && (
                <>
                  <MenuItem onClick={() => setDialog('alerts')}>
                    {t('signals.alertsAction')}
                  </MenuItem>
                  <MenuItem onClick={() => setDialog('passport')}>
                    {t('channels.passport')}
                  </MenuItem>
                  <MenuItem
                    tone="danger"
                    icon={<TrashIcon />}
                    onClick={() => {
                      remove.reset();
                      setDialog('delete');
                    }}
                  >
                    {t('common.delete')}
                  </MenuItem>
                </>
              )}
            </MenuContent>
          </Menu>
        )}
      </PageHeader>
      {failure && <p role="alert">{errorMessage(failure)}</p>}
      <ChannelPauseNote channel={channel} />
      <ChannelProblems channel={channel} />
      <Tabs
        value={tab}
        onValueChange={value => showTab(CHANNEL_TABS.find(one => one === value) ?? 'overview')}
      >
        <TabsList aria-label={channel.label} activateOnFocus={false}>
          {CHANNEL_TABS.filter(one => one !== 'targets' || canView).map(one => (
            <Tab key={one} value={one}>
              {TAB_LABELS[one]()}
              {one === 'targets' && targets.data && ` (${format().number(targets.data.length)})`}
            </Tab>
          ))}
        </TabsList>
        <TabsPanel value="overview" className={styles.tab}>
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
          <div className={styles.columns}>
            {canView && (
              <ChannelIssues
                channel={channel}
                search={search}
                onSearchChange={next =>
                  onSearchChange(search.tab ? { ...next, tab: search.tab } : next)
                }
                onChannelSetup={() => setDialog('edit')}
              />
            )}
          </div>
        </TabsPanel>
        <TabsPanel value="products" className={styles.tab}>
          <section aria-labelledby="channel-scope" className={styles.panel} data-full="true">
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
            {canEdit && (
              <div className={styles.actions}>
                <Button onClick={() => setDialog('edit')}>{t('common.edit')}</Button>
                <Button variant="outline" tone="neutral" onClick={() => setDialog('assets')}>
                  {t('common.assets')}
                </Button>
              </div>
            )}
          </section>
          <ChannelRequirements channel={channel.code} />
        </TabsPanel>
        <TabsPanel value="targets" className={styles.tab}>
          <div className={styles.columns}>
            {canView && <ChannelRuns channel={channel.code} />}
            {canReadReleases && <ChannelReleases channel={channel.code} />}
          </div>
          {canEdit && (
            <div>
              <Button
                onClick={() =>
                  void navigate({
                    to: '/$workspace/channels/$channel/targets/new',
                    params: { workspace, channel: channel.code },
                    search: {}
                  })
                }
              >
                {t('targets.add')}
              </Button>
            </div>
          )}
          {targets.data?.length === 0 && (
            <p className={styles.note}>{t('channels.noDeliveryTargets')}</p>
          )}
          {targets.data && targets.data.length > 0 && (
            <TargetsTable targets={targets.data.map(target => ({ channel, target }))} />
          )}
        </TabsPanel>
      </Tabs>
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
