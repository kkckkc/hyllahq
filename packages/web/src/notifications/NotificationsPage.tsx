import { Button } from '@hyllahq/components/Button';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { errorMessage } from '../attributes/attributeQueries';
import { PageHeader } from '../routes/PageHeader';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { notificationsQuery, useMarkNotificationsRead } from './notificationQueries';
import styles from './NotificationsPage.module.css';

/** What the user has been told, such as that the rights to an asset are about to expire. */
export const NotificationsPage = () => {
  const workspace = useWorkspaceId();
  const notifications = useQuery(notificationsQuery(workspace));
  const markRead = useMarkNotificationsRead(workspace);
  const items = notifications.data?.items ?? [];
  const unread = notifications.data?.unread ?? 0;

  return (
    <div className={styles.page}>
      <PageHeader
        eyebrow="Home"
        title="Inbox"
        subtitle={unread === 0 ? 'Nothing new' : `${unread} unread`}
      >
        <Button
          size="sm"
          variant="outline"
          tone="neutral"
          disabled={unread === 0 || markRead.isPending}
          onClick={() => markRead.mutate(undefined)}
        >
          Mark all as read
        </Button>
      </PageHeader>
      {notifications.error && <p role="alert">{errorMessage(notifications.error)}</p>}
      {notifications.data && items.length === 0 && (
        <p className={styles.empty}>No notifications.</p>
      )}
      {items.length > 0 && (
        <ul className={styles.list} aria-label="Notifications">
          {items.map(item => (
            <li key={item.id} className={styles.item} data-unread={item.read_at === null}>
              <span className={styles.title} data-unread={item.read_at === null}>
                {item.title}
              </span>
              <span>{item.body}</span>
              <span className={styles.meta}>
                {new Date(item.created_at).toLocaleString(undefined, {
                  dateStyle: 'medium',
                  timeStyle: 'short'
                })}
              </span>
              <div className={styles.actions}>
                {item.asset_id !== null && (
                  <Link
                    to="/$workspace/assets"
                    params={{ workspace }}
                    search={{
                      rights: item.kind === 'asset.rights_expired' ? 'expired' : 'expiring'
                    }}
                    onClick={() => item.read_at === null && markRead.mutate([item.id])}
                  >
                    Show in the asset library
                  </Link>
                )}
                {item.change_request_id !== null && (
                  <Link
                    to="/$workspace/changes"
                    params={{ workspace }}
                    search={item.kind === 'change.submitted' ? {} : { view: 'mine' }}
                    onClick={() => item.read_at === null && markRead.mutate([item.id])}
                  >
                    Show in Changes
                  </Link>
                )}
                {item.job_run_id !== null && (
                  <Link
                    to="/$workspace/jobs"
                    params={{ workspace }}
                    search={{ run: item.job_run_id }}
                    onClick={() => item.read_at === null && markRead.mutate([item.id])}
                  >
                    Show the changes
                  </Link>
                )}
                {item.view_id !== null && (
                  <Link
                    to="/$workspace/views/$viewId"
                    params={{ workspace, viewId: item.view_id }}
                    onClick={() => item.read_at === null && markRead.mutate([item.id])}
                  >
                    Open view
                  </Link>
                )}
                {item.kind === 'view.changed' && item.view_id === null && (
                  <span className={styles.meta}>This view is no longer available.</span>
                )}
                {item.read_at === null && (
                  <Button
                    size="sm"
                    variant="ghost"
                    tone="neutral"
                    onClick={() => markRead.mutate([item.id])}
                  >
                    Mark as read
                  </Button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};
