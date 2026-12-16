import type { Notification } from '@hyllahq/api-types/notificationsContract';
import { Link } from '@tanstack/react-router';
import { t } from '../i18n/i18n';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import styles from './NotificationsPage.module.css';

/** Where a notification that is not about a comment leads. */
export const NotificationLinks = ({ item }: { item: Notification }) => {
  const workspace = useWorkspaceId();
  return (
    <>
      {item.asset_id !== null && (
        <Link
          to="/$workspace/assets"
          params={{ workspace }}
          search={{ rights: item.kind === 'asset.rights_expired' ? 'expired' : 'expiring' }}
        >
          {t('notifications.showInTheAssetLibrary')}
        </Link>
      )}
      {item.change_request_id !== null && (
        <Link
          to="/$workspace/changes"
          params={{ workspace }}
          search={item.kind === 'change.submitted' ? {} : { view: 'mine' }}
        >
          {t('notifications.showInChanges')}
        </Link>
      )}
      {item.kind === 'audit.export_ready' && item.job_run_id !== null && (
        <Link
          to="/$workspace/settings/audit-log"
          params={{ workspace }}
          search={{ export: item.job_run_id }}
        >
          {t('notifications.openExport')}
        </Link>
      )}
      {item.kind !== 'audit.export_ready' && item.job_run_id !== null && (
        <Link to="/$workspace/jobs" params={{ workspace }} search={{ run: item.job_run_id }}>
          {t(
            item.kind === 'job.failed' ? 'notifications.showTheJob' : 'notifications.showTheChanges'
          )}
        </Link>
      )}
      {item.release_id !== null && item.release_channel !== null && (
        <Link
          to="/$workspace/channels"
          params={{ workspace }}
          search={{ channel: item.release_channel, release: item.release_id }}
        >
          {t('channels.rollbackOpen')}
        </Link>
      )}
      {item.kind === 'channel.rejected' && item.release_channel !== null && (
        <Link
          to="/$workspace/channels"
          params={{ workspace }}
          search={{ channel: item.release_channel }}
        >
          {t('notifications.openChannel')}
        </Link>
      )}
      {item.view_id !== null && (
        <Link to="/$workspace/views/$viewId" params={{ workspace, viewId: item.view_id }}>
          {t('notifications.openView')}
        </Link>
      )}
      {item.kind === 'view.changed' && item.view_id === null && (
        <span className={styles.meta}>{t('notifications.thisViewIsNoLonger')}</span>
      )}
    </>
  );
};
