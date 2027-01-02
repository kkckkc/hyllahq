import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { t } from '../i18n/i18n';
import { Pill } from '../lib/Pill';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import overview from '../channels/ChannelOverview.module.css';
import styles from './Releases.module.css';
import { releasesPageQuery } from './releaseQueries';
import {
  byTurn,
  releaseName,
  releaseNotes,
  releaseNumber,
  releaseStatus,
  releaseTime,
  releaseTone
} from './releaseText';

const CARDS = 3;

/** What is to be sent next, and the release that was sent last. */
export const UpcomingReleases = () => {
  const workspace = useWorkspaceId();
  const upcoming = useQuery(releasesPageQuery(workspace, { group: 'upcoming' }));
  const published = useQuery(releasesPageQuery(workspace, { group: 'published' }, 0, 1));
  if (!upcoming.data || !published.data) return null;
  const last = published.data.slice(0, 1);
  const shown = [...upcoming.data.toSorted(byTurn).slice(0, CARDS - last.length), ...last];
  if (shown.length === 0) return null;
  return (
    <section aria-label={t('releases.comingUp')}>
      <ul className={styles.cards}>
        {shown.map(release => {
          const { text, warn } = releaseNotes(release);
          return (
            <li key={release.id} className={overview.card}>
              <div className={styles.cardHead}>
                <span className={styles.code}>{releaseNumber(release.number)}</span>
                <Link
                  to="/$workspace/releases/$id"
                  params={{ workspace, id: release.id }}
                  className={[overview.cardLink, styles.cardName].join(' ')}
                >
                  {releaseName(release)}
                </Link>
                <Pill tone={releaseTone(release)}>{releaseStatus(release)}</Pill>
              </div>
              <p className={styles.hint}>{releaseTime(release)}</p>
              {text !== '' && (
                <p className={styles.note} data-tone={warn ? 'warn' : undefined}>
                  {text}
                </p>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
};
