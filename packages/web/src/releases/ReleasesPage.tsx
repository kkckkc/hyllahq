import { useEffect } from 'react';
import type { WorkspaceRelease } from '@hyllahq/api-types/workspaceReleasesContract';
import { Button } from '@hyllahq/components/Button';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@hyllahq/components/Table';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { errorMessage } from '../attributes/attributeQueries';
import { useCan } from '../auth/workspaceAccess';
import { ChoiceSelect } from '../channels/ChoiceSelect';
import { channelsQuery } from '../channels/channelQueries';
import { format, t } from '../i18n/i18n';
import { PageHeader } from '../routes/PageHeader';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { rememberSearch } from '../lib/lastSearch';
import styles from './Releases.module.css';
import { releasesPageKey } from './releasesPageKey';
import { releasesQuery } from './releaseQueries';
import { releaseStatus, releaseTime, releaseTitle } from './releaseText';

/** The releases of all channels, or of one of them. */
export const ReleasesPage = ({
  channel,
  onChannelChange
}: {
  channel: string | undefined;
  onChannelChange: (channel: string | undefined) => void;
}) => {
  const workspace = useWorkspaceId();
  const navigate = useNavigate();
  useEffect(() => rememberSearch(releasesPageKey(workspace), { channel }), [workspace, channel]);
  const canPublish = useCan('schema.edit');
  const releases = useInfiniteQuery(releasesQuery(workspace, channel));
  const channels = useQuery(channelsQuery(workspace));
  const items = releases.data?.pages.flat() ?? [];
  const labelOf = (code: string) => channels.data?.find(one => one.code === code)?.label ?? code;
  const channelsOf = (release: WorkspaceRelease) =>
    [...new Set(release.channels.map(part => part.channel))].map(labelOf).join(', ');
  return (
    <div className={styles.page}>
      <PageHeader
        eyebrow={t('common.dataInOut')}
        title={t('channels.releases')}
        subtitle={t('releases.subtitle')}
      >
        {canPublish && (
          <Button
            onClick={() => void navigate({ to: '/$workspace/releases/new', params: { workspace } })}
          >
            {t('releases.new')}
          </Button>
        )}
      </PageHeader>
      <div className={styles.filter}>
        <ChoiceSelect
          label={t('common.channel')}
          value={channel ?? ''}
          items={[
            { value: '', label: t('releases.allChannels') },
            ...(channels.data ?? []).map(({ code, label }) => ({ value: code, label }))
          ]}
          onChange={code => onChannelChange(code === '' ? undefined : code)}
        />
      </div>
      {releases.error && <p role="alert">{errorMessage(releases.error)}</p>}
      {releases.data && items.length === 0 && (
        <p className={styles.muted}>{t('channels.noReleases')}</p>
      )}
      {items.length > 0 && (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('common.name')}</TableHead>
              <TableHead>{t('common.status')}</TableHead>
              <TableHead>{t('releases.time')}</TableHead>
              <TableHead>{t('common.channels')}</TableHead>
              <TableHead>{t('common.products')}</TableHead>
              <TableHead>{t('releases.blocked')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {items.map(release => (
              <TableRow key={release.id}>
                <TableCell>
                  <Link
                    to="/$workspace/releases/$id"
                    params={{ workspace, id: release.id }}
                    className={styles.link}
                  >
                    {releaseTitle(release)}
                  </Link>
                  {release.rollback_of !== null && (
                    <div className={styles.muted}>{release.rollback_of.reason}</div>
                  )}
                </TableCell>
                <TableCell>{releaseStatus(release)}</TableCell>
                <TableCell>{releaseTime(release)}</TableCell>
                <TableCell>{channelsOf(release)}</TableCell>
                <TableCell>
                  {release.products === null ? '–' : format().number(release.products)}
                </TableCell>
                <TableCell>{format().number(release.blocked_products)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      {releases.hasNextPage && (
        <div>
          <Button
            variant="ghost"
            disabled={releases.isFetchingNextPage}
            onClick={() => void releases.fetchNextPage()}
          >
            {t('channels.moreReleases')}
          </Button>
        </div>
      )}
    </div>
  );
};
