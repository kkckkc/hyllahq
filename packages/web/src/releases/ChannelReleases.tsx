import type { DeliveryTarget } from '@hyllahq/api-types/deliveriesContract';
import type { WorkspaceRelease } from '@hyllahq/api-types/workspaceReleasesContract';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { errorMessage } from '../attributes/attributeQueries';
import styles from '../channels/ChannelOverview.module.css';
import { format, t } from '../i18n/i18n';
import { Pill } from '../lib/Pill';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { currentReleasesQuery, releasesQuery } from './releaseQueries';
import { publicationStatus, releaseStatus, releaseTime, releaseTitle } from './releaseText';

const LATEST = 5;

type PublicationState = NonNullable<WorkspaceRelease['state']>;

/** Those that wait for someone, went wrong or are done; the others are under way. */
const STATE_TONES: Partial<Record<PublicationState, 'good' | 'warn' | 'bad'>> = {
  waiting_reviews: 'warn',
  waiting_approval: 'warn',
  blocked: 'bad',
  failed: 'bad',
  partial: 'warn',
  published: 'good'
};

/** The latest releases that include a channel. */
export const ChannelReleases = ({
  channel,
  targets
}: {
  channel: string;
  targets: readonly DeliveryTarget[];
}) => {
  const workspace = useWorkspaceId();
  const releases = useInfiniteQuery(releasesQuery(workspace, channel, LATEST));
  const items = releases.data?.pages[0] ?? [];
  const current = useQuery(currentReleasesQuery(workspace, channel));
  const following = targets.filter(({ follows }) => follows === 'releases');
  const error = releases.error ?? current.error;
  return (
    <section aria-labelledby="channel-releases" className={styles.panel}>
      <div className={styles.blockHead}>
        <h2 id="channel-releases">{t('channels.releases')}</h2>
        <Link
          to="/$workspace/releases"
          params={{ workspace }}
          search={{ channel }}
          className={styles.textLink}
        >
          {t('releases.showAll')}
        </Link>
      </div>
      {error && <p role="alert">{errorMessage(error)}</p>}
      {releases.data && items.length === 0 && (
        <p className={styles.note}>{t('releases.noneInChannel')}</p>
      )}
      {following.length > 0 && items.length > 0 && (
        <p className={styles.note}>
          {t('channels.releasesFor', { targets: format().list(following.map(({ name }) => name)) })}
        </p>
      )}
      <ul className={styles.stack}>
        {items.map(release => {
          // How it went here, which can differ from the release as a whole
          const here = release.channels.filter(part => part.channel === channel);
          const states = [...new Set(here.flatMap(part => part.publication?.state ?? []))];
          const live = current.data?.live.some(part => part.release.id === release.id) ?? false;
          return (
            <li key={release.id} className={styles.channelRow}>
              <div className={styles.cardHead}>
                <Link
                  to="/$workspace/releases/$id"
                  params={{ workspace, id: release.id }}
                  className={styles.cardLink}
                >
                  {releaseTitle(release)}
                </Link>
                <span className={styles.rowPills}>
                  {live && <Pill tone="good">{t('releases.live')}</Pill>}
                  {states.length === 0 ? (
                    <Pill>{releaseStatus(release)}</Pill>
                  ) : (
                    states.map(state => (
                      <Pill key={state} tone={STATE_TONES[state]}>
                        {publicationStatus(state)}
                      </Pill>
                    ))
                  )}
                </span>
              </div>
              <p className={styles.note}>{releaseTime(release)}</p>
            </li>
          );
        })}
      </ul>
    </section>
  );
};
