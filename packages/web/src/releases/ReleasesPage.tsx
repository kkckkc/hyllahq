import type { ReleaseGroup, WorkspaceRelease } from '@hyllahq/api-types/workspaceReleasesContract';
import { Button } from '@hyllahq/components/Button';
import { Input } from '@hyllahq/components/Input';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@hyllahq/components/Table';
import { Tab, Tabs, TabsList, TabsPanel } from '@hyllahq/components/Tabs';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { useEffect, useEffectEvent, useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { useCan } from '../auth/workspaceAccess';
import overview from '../channels/ChannelOverview.module.css';
import { ChoiceSelect } from '../channels/ChoiceSelect';
import { channelsQuery } from '../channels/channelQueries';
import { PAGE } from '../channels/Pagination';
import { format, t } from '../i18n/i18n';
import { rememberSearch } from '../lib/lastSearch';
import { Pill } from '../lib/Pill';
import { PageHeader } from '../routes/PageHeader';
import { useChannelTargets } from '../targets/targetQueries';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import styles from './Releases.module.css';
import { PageFooter } from './PageFooter';
import { releaseCountsQuery, releasesPageQuery } from './releaseQueries';
import type { Period, ReleasesSearch } from './releasesSearch';
import { releasesPageKey } from './releasesPageKey';
import {
  releaseDelivery,
  releaseName,
  releaseNumber,
  releaseStatus,
  releaseTime,
  releaseTone
} from './releaseText';
import { UpcomingReleases } from './UpcomingReleases';

const SEARCH_DELAY_MS = 300;

const GROUPS: Record<'all' | ReleaseGroup, () => string> = {
  all: () => t('releases.all'),
  upcoming: () => t('releases.upcoming'),
  published: () => t('channels.publication_published'),
  rolled_back: () => t('releases.rolledBack')
};

const PERIOD_LABELS: Record<Period, () => string> = {
  month: () => t('releases.lastMonth'),
  quarter: () => t('releases.lastQuarter'),
  year: () => t('releases.lastYear')
};

const figure = (value: number | null) => (value === null ? '–' : format().number(value));

const ReleaseRow = ({
  release,
  channelLabel
}: {
  release: WorkspaceRelease;
  channelLabel: (code: string) => string;
}) => {
  const workspace = useWorkspaceId();
  const { text, warn } = releaseDelivery(release);
  const channels = [...new Set(release.channels.map(part => part.channel))].map(channelLabel);
  return (
    <TableRow>
      <TableCell className={styles.code}>{releaseNumber(release.number)}</TableCell>
      <TableCell>
        <Link
          to="/$workspace/releases/$id"
          params={{ workspace, id: release.id }}
          className={styles.link}
        >
          {releaseName(release)}
        </Link>
        {release.rollback_of !== null && (
          <div className={styles.hint}>{release.rollback_of.reason}</div>
        )}
      </TableCell>
      <TableCell>
        <Pill tone={releaseTone(release)}>{releaseStatus(release)}</Pill>
      </TableCell>
      <TableCell className={styles.hint}>{releaseTime(release)}</TableCell>
      <TableCell className={styles.number}>{figure(release.products)}</TableCell>
      <TableCell className={styles.number}>{figure(release.changed_products)}</TableCell>
      <TableCell>
        {channels.join(', ')}
        <div className={styles.note} data-tone={warn ? 'warn' : undefined}>
          {text}
        </div>
      </TableCell>
      <TableCell className={styles.hint}>{release.created_by_name ?? '–'}</TableCell>
    </TableRow>
  );
};

/** The releases of all channels, and what is to be sent next. */
export const ReleasesPage = ({
  search,
  onSearchChange
}: {
  search: ReleasesSearch;
  onSearchChange: (search: ReleasesSearch) => void;
}) => {
  const workspace = useWorkspaceId();
  const navigate = useNavigate();
  const { group, channel, target, period, q } = search;
  useEffect(() => rememberSearch(releasesPageKey(workspace), search), [workspace, search]);
  const [text, setText] = useState(q ?? '');
  const searchFor = useEffectEvent((words: string) => {
    if (words !== (q ?? '')) onSearchChange({ ...search, q: words });
  });
  useEffect(() => {
    const timer = setTimeout(() => searchFor(text.trim()), SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [text]);

  const asked = JSON.stringify(search);
  const [page, setPage] = useState({ asked, offset: 0 });
  // Limited to something else, the list starts over
  const offset = page.asked === asked ? page.offset : 0;
  const canPublish = useCan('schema.edit');
  const canSetPolicy = useCan('members.manage');
  const releases = useQuery(releasesPageQuery(workspace, search, offset));
  const counts = useQuery(releaseCountsQuery(workspace, search));
  const channels = useQuery(channelsQuery(workspace));
  const targets = useChannelTargets().channels.flatMap(one => one.targets);
  const shown = group ?? 'all';
  const total = counts.data?.[shown] ?? 0;
  const items = releases.data ?? [];
  const isLimited = [group, channel, target, period, q].some(one => one !== undefined);
  const error = releases.error ?? counts.error;
  return (
    <div className={styles.page}>
      <PageHeader
        eyebrow={t('navigation.publishing')}
        title={t('channels.releases')}
        subtitle={t('releases.subtitle')}
      >
        {canSetPolicy && (
          <Button
            variant="ghost"
            onClick={() =>
              void navigate({ to: '/$workspace/settings/release-policy', params: { workspace } })
            }
          >
            {t('releases.policy')}
          </Button>
        )}
        {canPublish && (
          <Button
            onClick={() => void navigate({ to: '/$workspace/releases/new', params: { workspace } })}
          >
            {t('releases.new')}
          </Button>
        )}
      </PageHeader>
      <UpcomingReleases />
      {error && <p role="alert">{errorMessage(error)}</p>}
      <Tabs
        value={shown}
        onValueChange={value =>
          onSearchChange({
            ...search,
            group: (Object.keys(GROUPS) as (keyof typeof GROUPS)[]).find(
              (one): one is ReleaseGroup => one !== 'all' && one === value
            )
          })
        }
      >
        <TabsList aria-label={t('channels.releases')} activateOnFocus={false}>
          {(Object.keys(GROUPS) as (keyof typeof GROUPS)[]).map(one => (
            <Tab key={one} value={one}>
              {GROUPS[one]()}
              {counts.data && (
                <span className={overview.tabCount}>{format().number(counts.data[one])}</span>
              )}
            </Tab>
          ))}
        </TabsList>
        <TabsPanel value={shown} className={overview.tab}>
          <div className={styles.filters}>
            <Input
              type="search"
              aria-label={t('releases.search')}
              placeholder={t('releases.search')}
              maxLength={100}
              value={text}
              onChange={event => setText(event.target.value)}
            />
            <ChoiceSelect
              label={t('releases.period')}
              value={period ?? ''}
              items={[
                { value: '', label: t('releases.anyTime') },
                ...(Object.keys(PERIOD_LABELS) as Period[]).map(value => ({
                  value,
                  label: PERIOD_LABELS[value]()
                }))
              ]}
              onChange={value => onSearchChange({ ...search, period: value as Period })}
            />
            <ChoiceSelect
              label={t('common.channel')}
              value={channel ?? ''}
              items={[
                { value: '', label: t('releases.allChannels') },
                ...(channels.data ?? []).map(({ code, label }) => ({ value: code, label }))
              ]}
              onChange={value => onSearchChange({ ...search, channel: value })}
            />
            <ChoiceSelect
              label={t('releases.target')}
              value={target ?? ''}
              items={[
                { value: '', label: t('releases.anyTarget') },
                ...targets
                  .filter(one => one.follows !== 'live' || one.id === target)
                  .map(({ id, name }) => ({ value: id, label: name }))
              ]}
              onChange={value => onSearchChange({ ...search, target: value })}
            />
          </div>
          {releases.data && items.length === 0 && (
            <div className={overview.empty}>
              <p>{t(isLimited ? 'releases.noMatch' : 'channels.noReleases')}</p>
            </div>
          )}
          {items.length > 0 && (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('releases.number')}</TableHead>
                  <TableHead>{t('releases.release')}</TableHead>
                  <TableHead>{t('common.status')}</TableHead>
                  <TableHead>{t('releases.time')}</TableHead>
                  <TableHead className={styles.number}>{t('common.products')}</TableHead>
                  <TableHead className={styles.number}>{t('releases.changed')}</TableHead>
                  <TableHead>{t('releases.deliveredTo')}</TableHead>
                  <TableHead>{t('releases.createdBy')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {items.map(release => (
                  <ReleaseRow
                    key={release.id}
                    release={release}
                    channelLabel={code =>
                      channels.data?.find(one => one.code === code)?.label ?? code
                    }
                  />
                ))}
              </TableBody>
            </Table>
          )}
          {items.length > 0 && (
            <PageFooter
              offset={offset}
              shown={items.length}
              total={total}
              size={PAGE}
              onChange={next => setPage({ asked, offset: next })}
            />
          )}
        </TabsPanel>
      </Tabs>
    </div>
  );
};
