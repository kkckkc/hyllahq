import { useQuery } from '@tanstack/react-query';
import { changeCountQuery } from '../changes/changeRequestQueries';
import { openConflictCountQuery } from '../conflicts/conflictQueries';
import { unreadNotificationsQuery } from '../notifications/notificationQueries';
import { openAssignedTasksQuery } from '../tasks/taskQueries';
import { useWorkspaceId } from '../workspaces/currentWorkspace';

/**
 * What waits for the user: unread notifications, changes to approve, conflicts to review and tasks
 * to do. The sidebar and the inbox read the same queries, so they share the cache.
 */
export const useAttentionCounts = () => {
  const workspace = useWorkspaceId();
  const unread = useQuery(unreadNotificationsQuery(workspace)).data ?? 0;
  const conflicts = useQuery(openConflictCountQuery(workspace)).data?.open ?? 0;
  const changes = useQuery(changeCountQuery(workspace)).data?.awaiting_me ?? 0;
  const tasks = useQuery(openAssignedTasksQuery(workspace)).data ?? 0;
  return { unread, changes, conflicts, tasks, total: unread + changes + conflicts + tasks };
};
