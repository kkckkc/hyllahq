import { Button } from '@hyllahq/components/Button';
import type { Release } from '@hyllahq/api-types/releasesContract';
import type { WorkspaceRelease } from '@hyllahq/api-types/workspaceReleasesContract';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { errorMessage } from '../attributes/attributeQueries';
import styles from '../channels/ChannelOverview.module.css';
import { t } from '../i18n/i18n';
import { api } from '../lib/apiClient';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { localesQuery } from '../locales/localeQueries';
import { currentReleasesQuery, releasesQuery } from './releaseQueries';
import { publicationStatus, releaseStatus, releaseTime, releaseTitle } from './releaseText';

const LATEST = 5;

/** The releases of a channel in each locale, or that there is none. */
const PerLocale = ({
  releases,
  listed,
  none
}: {
  releases: Release[];
  /** The latest releases, which tell what a rollback undoes */
  listed: readonly WorkspaceRelease[];
  none: string;
}) => {
  const workspace = useWorkspaceId();
  const locales = useQuery(localesQuery(workspace));
  if (releases.length === 0) return none;
  return releases.map(release => {
    const { id, locale, name, rollback, published_at, publication, created_at } = release;
    const state = publication?.state ?? null;
    return (
      <div key={id}>
        <Link to="/$workspace/releases/$id" params={{ workspace, id: release.release.id }}>
          {releaseTitle({
            number: release.release.number,
            name,
            rollback: rollback !== undefined,
            rollback_of: listed.find(one => one.id === release.release.id)?.rollback_of ?? null
          })}
        </Link>{' '}
        {[
          ...(locale === ''
            ? []
            : [locales.data?.find(one => one.code === locale)?.label ?? locale]),
          ...(published_at === null && state !== null ? [publicationStatus(state)] : []),
          releaseTime({ state, published_at, options: publication?.options ?? null, created_at })
        ].join(' · ')}
      </div>
    );
  });
};

/** The latest releases that include a channel, and whether the user is told of its rollbacks. */
export const ChannelReleases = ({ channel }: { channel: string }) => {
  const workspace = useWorkspaceId();
  const client = useQueryClient();
  const releases = useInfiniteQuery(releasesQuery(workspace, channel, LATEST));
  const items = releases.data?.pages[0] ?? [];
  const current = useQuery(currentReleasesQuery(workspace, channel));
  const watchKey = ['release-watch', workspace, channel];
  const watch = useQuery({
    queryKey: watchKey,
    queryFn: () => api.releases.rollback.watch({ workspace, channel })
  });
  const switchWatch = useMutation({
    mutationFn: (watching: boolean) =>
      api.releases.rollback.setWatch({ workspace, channel, watching }),
    onSuccess: data => client.setQueryData(watchKey, data)
  });
  const error = releases.error ?? current.error ?? watch.error ?? switchWatch.error;
  return (
    <section aria-labelledby="channel-releases" className={styles.panel} data-wide="true">
      <h2 id="channel-releases">{t('channels.releases')}</h2>
      {error && <p role="alert">{errorMessage(error)}</p>}
      {releases.data && items.length === 0 && (
        <p className={styles.note}>{t('releases.noneInChannel')}</p>
      )}
      {current.data && (items.length > 0 || current.data.live.length > 0) && (
        <dl className={styles.facts}>
          <dt>{t('releases.live')}</dt>
          <dd>
            <PerLocale releases={current.data.live} listed={items} none={t('releases.liveNone')} />
          </dd>
          <dt>{t('releases.next')}</dt>
          <dd>
            <PerLocale releases={current.data.next} listed={items} none={t('releases.nextNone')} />
          </dd>
        </dl>
      )}
      <ul className={styles.targets}>
        {items.map(release => {
          // How it went here, which can differ from the release as a whole
          const here = release.channels.filter(part => part.channel === channel);
          const states = new Set(here.flatMap(part => part.publication?.state ?? []));
          return (
            <li key={release.id}>
              <Link to="/$workspace/releases/$id" params={{ workspace, id: release.id }}>
                {releaseTitle(release)}
              </Link>
              <span>
                {states.size === 0
                  ? releaseStatus(release)
                  : [...states].map(publicationStatus).join(', ')}
              </span>
              <span>{releaseTime(release)}</span>
            </li>
          );
        })}
      </ul>
      <div className={styles.actions}>
        <Link to="/$workspace/releases" params={{ workspace }} search={{ channel }}>
          {t('releases.showAll')}
        </Link>
        {watch.data && (
          <Button
            variant="ghost"
            size="sm"
            disabled={switchWatch.isPending}
            onClick={() => switchWatch.mutate(!watch.data.watching)}
          >
            {t(watch.data.watching ? 'channels.rollbackUnwatch' : 'channels.rollbackWatch')}
          </Button>
        )}
      </div>
    </section>
  );
};
