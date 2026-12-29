import type { Notification } from '@hyllahq/api-types/notificationsContract';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useCan } from '../auth/workspaceAccess';
import { entityQuery } from '../catalog/entityDetailQueries';
import { t } from '../i18n/i18n';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import styles from './NotificationsPage.module.css';

/** Where a notification that is not about a comment leads. */
export const NotificationLinks = ({ item }: { item: Notification }) => {
  const workspace = useWorkspaceId();
  // Watchers of a channel are told about its live deliveries, which not all of them may open
  const canEdit = useCan('schema.edit');
  // What a record lacks of the assets it is required to have
  const aboutAssets = item.kind === 'asset.missing' || item.kind.startsWith('document.');
  const product = useQuery({
    ...entityQuery(workspace, item.entity_id ?? ''),
    enabled: (item.kind === 'signal.alert' || aboutAssets) && item.entity_id !== null
  });
  // About what a bulk action or import proposed, together
  const proposals = item.kind.startsWith('change.');
  return (
    <>
      {item.kind === 'signal.alert' && product.data && (
        <Link
          to="/$workspace/catalog/$entityTypeId/$entityId"
          params={{
            workspace,
            entityTypeId: product.data.entity_type_id,
            entityId: product.data.id
          }}
          search={{ tab: 'signals' }}
        >
          {t('notifications.openProduct')}
        </Link>
      )}
      {aboutAssets && product.data && (
        <Link
          to="/$workspace/catalog/$entityTypeId/$entityId"
          params={{
            workspace,
            entityTypeId: product.data.entity_type_id,
            entityId: product.data.id
          }}
          search={{ tab: 'assets' }}
        >
          {t(
            item.kind === 'asset.missing'
              ? 'notifications.showTheAssets'
              : 'notifications.showTheDocuments'
          )}
        </Link>
      )}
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
      {proposals && item.job_run_id !== null && (
        <Link
          to="/$workspace/changes"
          params={{ workspace }}
          search={{
            ...(item.kind === 'change.submitted' ? {} : { view: 'mine' as const }),
            run: item.job_run_id
          }}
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
      {item.kind === 'channel.issues_export_ready' &&
        item.job_run_id !== null &&
        item.release_channel !== null && (
          <Link
            to="/$workspace/channels/$channel"
            params={{ workspace, channel: item.release_channel }}
            search={{ export: item.job_run_id }}
          >
            {t('notifications.openExport')}
          </Link>
        )}
      {!item.kind.endsWith('export_ready') && !proposals && item.job_run_id !== null && (
        <Link to="/$workspace/jobs" params={{ workspace }} search={{ run: item.job_run_id }}>
          {t(
            item.kind === 'job.failed' ? 'notifications.showTheJob' : 'notifications.showTheChanges'
          )}
        </Link>
      )}
      {item.release_id !== null && item.release_channel !== null && (
        <Link
          to="/$workspace/channels/$channel"
          params={{ workspace, channel: item.release_channel }}
          search={{ release: item.release_id }}
        >
          {t(
            item.kind === 'release.rollback' ? 'channels.rollbackOpen' : 'notifications.openRelease'
          )}
        </Link>
      )}
      {item.kind.startsWith('recurring.') && (
        <Link to="/$workspace/settings/shared-workspaces" params={{ workspace }}>
          {t('workspacePublications.title')}
        </Link>
      )}
      {item.live_delivery_id !== null && canEdit && (
        <Link
          to="/$workspace/live-deliveries/$id"
          params={{ workspace, id: item.live_delivery_id }}
        >
          {t('liveDeliveries.open')}
        </Link>
      )}
      {item.kind === 'channel.rejected' && item.release_channel !== null && (
        <Link
          to="/$workspace/channels/$channel"
          params={{ workspace, channel: item.release_channel }}
          search={{}}
        >
          {t('notifications.openChannel')}
        </Link>
      )}
      {item.tree_code !== null && (
        <Link
          to="/$workspace/category-trees/$treeCode"
          params={{ workspace, treeCode: item.tree_code }}
        >
          {t('notifications.openTaxonomy')}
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
