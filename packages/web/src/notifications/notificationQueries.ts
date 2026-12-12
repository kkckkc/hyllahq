import { queryOptions, useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/apiClient';

const POLL_MS = 60_000;

export const notificationsQuery = (workspace: string) =>
  queryOptions({
    queryKey: ['notifications', workspace],
    queryFn: () =>
      api.notifications.list({ workspace, unread_only: 'false', limit: 100, offset: 0 }),
    refetchInterval: POLL_MS
  });

/** How many notifications the user has not read, for the badge of the inbox. */
export const unreadNotificationsQuery = (workspace: string) =>
  queryOptions({
    queryKey: ['notifications', workspace, 'unread'],
    queryFn: () => api.notifications.list({ workspace, unread_only: 'true', limit: 1, offset: 0 }),
    select: page => page.unread,
    refetchInterval: POLL_MS
  });

export const useMarkNotificationsRead = (workspace: string) => {
  const queryClient = useQueryClient();
  return useMutation({
    /** Without ids, every notification. */
    mutationFn: (ids?: string[]) => api.notifications.markRead({ workspace, ids }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['notifications', workspace] })
  });
};
