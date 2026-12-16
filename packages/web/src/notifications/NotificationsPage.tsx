import { format, t } from '../i18n/i18n';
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
        eyebrow={t('navigation.home')}
        title={t('common.inbox')}
        subtitle={
          unread === 0 ? t('notifications.nothingNew') : t('notifications.unread', { unread })
        }
      >
        <Button
          size="sm"
          variant="outline"
          tone="neutral"
          disabled={unread === 0 || markRead.isPending}
          onClick={() => markRead.mutate(undefined)}
        >
          {t('notifications.markAllAsRead')}
        </Button>
      </PageHeader>
      {notifications.error && <p role="alert">{errorMessage(notifications.error)}</p>}
      {notifications.data && items.length === 0 && (
        <p className={styles.empty}>{t('notifications.noNotifications')}</p>
      )}
      {items.length > 0 && (
        <ul className={styles.list} aria-label={t('notifications.notifications')}>
          {items.map(item => (
            <li key={item.id} className={styles.item} data-unread={item.read_at === null}>
              <span className={styles.title} data-unread={item.read_at === null}>
                {item.title}
              </span>
              <span>{item.body}</span>
              <span className={styles.meta}>{format().dateTime(item.created_at)}</span>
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
                    {t('notifications.showInTheAssetLibrary')}
                  </Link>
                )}
                {item.change_request_id !== null && (
                  <Link
                    to="/$workspace/changes"
                    params={{ workspace }}
                    search={item.kind === 'change.submitted' ? {} : { view: 'mine' }}
                    onClick={() => item.read_at === null && markRead.mutate([item.id])}
                  >
                    {t('notifications.showInChanges')}
                  </Link>
                )}
                {item.job_run_id !== null && (
                  <Link
                    to="/$workspace/jobs"
                    params={{ workspace }}
                    search={{ run: item.job_run_id }}
                    onClick={() => item.read_at === null && markRead.mutate([item.id])}
                  >
                    {t('notifications.showTheChanges')}
                  </Link>
                )}
                {item.release_id !== null && item.release_channel !== null && (
                  <Link
                    to="/$workspace/channels"
                    params={{ workspace }}
                    search={{ channel: item.release_channel, release: item.release_id }}
                    onClick={() => item.read_at === null && markRead.mutate([item.id])}
                  >
                    {t('channels.rollbackOpen')}
                  </Link>
                )}
                {item.view_id !== null && (
                  <Link
                    to="/$workspace/views/$viewId"
                    params={{ workspace, viewId: item.view_id }}
                    onClick={() => item.read_at === null && markRead.mutate([item.id])}
                  >
                    {t('notifications.openView')}
                  </Link>
                )}
                {item.kind === 'view.changed' && item.view_id === null && (
                  <span className={styles.meta}>{t('notifications.thisViewIsNoLonger')}</span>
                )}
                {item.read_at === null && (
                  <Button
                    size="sm"
                    variant="ghost"
                    tone="neutral"
                    onClick={() => markRead.mutate([item.id])}
                  >
                    {t('notifications.markAsRead')}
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
