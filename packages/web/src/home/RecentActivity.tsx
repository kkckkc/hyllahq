import type { HomeActivity } from '@hyllahq/api-types/homeContract';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { t } from '../i18n/i18n';
import { ago } from '../lib/ago';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import styles from './Home.module.css';
import { hueOf, initialsOf } from './actorAvatar';
import { homeActivityQuery } from './homeQueries';

const text = (item: HomeActivity) => {
  if (item.kind === 'import' || item.kind === 'bulk' || item.kind === 'job') {
    return t(`home.${item.kind}`, { count: item.records });
  }
  const actor = item.actor ?? t('home.someone');
  if (item.kind === 'configuration') {
    return t('home.configurationChanged', {
      actor,
      subject: item.subject.label ?? item.subject.id
    });
  }
  const record = item.subject.label ?? t('home.untitled');
  if (item.records > 1) {
    return t('home.recordsChanged', { actor, record, count: item.records - 1 });
  }
  if (item.type === 'record.created') return t('home.recordCreated', { actor, record });
  if (item.type === 'record.deleted') return t('home.recordDeleted', { actor, record });
  return t('home.recordChanged', { actor, record });
};

/** Recent changes, imports and bulk edits the user can see, each opening what it changed. */
export const RecentActivity = () => {
  const workspace = useWorkspaceId();
  const activity = useQuery(homeActivityQuery(workspace));
  if (!activity.data) return null;

  const line = (item: HomeActivity) => {
    const content = (
      <>
        <span
          className={styles.avatar}
          style={
            item.actor === null ? undefined : { background: `oklch(0.5 0.1 ${hueOf(item.actor)})` }
          }
          title={item.actor ?? t('home.someone')}
          aria-hidden="true"
        >
          {item.actor === null ? '' : initialsOf(item.actor)}
        </span>
        <span className={styles.activityText}>{text(item)}</span>
        <span className={styles.muted}>{ago(item.occurred_at)}</span>
      </>
    );
    if (item.job !== null) {
      return (
        <Link
          className={styles.row}
          to="/$workspace/jobs"
          params={{ workspace }}
          search={{ run: item.job }}
        >
          {content}
        </Link>
      );
    }
    const typeId = item.subject.entity_type_id;
    if (typeId !== null && item.type !== 'record.deleted') {
      return (
        <Link
          className={styles.row}
          to="/$workspace/catalog/$entityTypeId/$entityId"
          params={{ workspace, entityTypeId: typeId, entityId: item.subject.id }}
        >
          {content}
        </Link>
      );
    }
    return <div className={styles.row}>{content}</div>;
  };

  return (
    <section aria-labelledby="recent-activity-heading" className={styles.panel}>
      <h2 id="recent-activity-heading" className={`${styles.title} ${styles.panelTitle}`}>
        {t('home.recentActivity')}
      </h2>
      {activity.data.length === 0 ? (
        <p className={`${styles.muted} ${styles.panelEmpty}`}>{t('home.noActivity')}</p>
      ) : (
        <ul className={styles.rows}>
          {activity.data.map(item => (
            <li key={item.id}>{line(item)}</li>
          ))}
        </ul>
      )}
    </section>
  );
};
