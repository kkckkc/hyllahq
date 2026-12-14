import { useQuery } from '@tanstack/react-query';
import { changeCountQuery } from '../changes/changeRequestQueries';
import { openConflictCountQuery } from '../conflicts/conflictQueries';
import { unreadNotificationsQuery } from '../notifications/notificationQueries';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { t } from '../i18n/i18n';
import type { PageId } from './pages';

export type AttentionCount = { value: number; unit: string };

/**
 * What waits for the user: unread notifications, changes to approve and conflicts to review. The
 * sidebar and the tab bar of the inbox read the same queries, so they share the cache.
 */
export const useAttentionCounts = () => {
  const workspace = useWorkspaceId();
  const unread = useQuery(unreadNotificationsQuery(workspace)).data ?? 0;
  const conflicts = useQuery(openConflictCountQuery(workspace)).data?.open ?? 0;
  const changes = useQuery(changeCountQuery(workspace)).data?.awaiting_me ?? 0;
  const byPage: Partial<Record<PageId, AttentionCount>> = {
    inbox: { value: unread, unit: t('routes.unitUnread') },
    changes: { value: changes, unit: t('routes.unitToApprove') },
    conflicts: { value: conflicts, unit: t('routes.unitToReview') }
  };
  return { byPage, total: unread + changes + conflicts };
};
