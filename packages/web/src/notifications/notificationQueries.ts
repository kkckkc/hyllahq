import type { NotificationEvent } from '@hyllahq/api-types/notificationsContract';
import { keepPreviousData, queryOptions, useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/apiClient';

const POLL_MS = 60_000;

/** `selected` is listed even if it is not delivered to the inbox, as a link to it may be. */
export const notificationsQuery = (workspace: string, selected?: string) =>
  queryOptions({
    queryKey: ['notifications', workspace, 'list', selected ?? null],
    queryFn: () =>
      api.notifications.list({
        workspace,
        unread_only: 'false',
        limit: 100,
        offset: 0,
        selected
      }),
    placeholderData: keepPreviousData,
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

export const notificationPreferencesQuery = (workspace: string) =>
  queryOptions({
    queryKey: ['notification-preferences', workspace],
    queryFn: () => api.notifications.preferences.get({ workspace })
  });

export const useUpdatePreference = (workspace: string) => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (change: { event: NotificationEvent; channel: string; enabled: boolean }) =>
      api.notifications.preferences.update({ workspace, changes: [change] }),
    onSuccess: data =>
      queryClient.setQueryData(notificationPreferencesQuery(workspace).queryKey, data)
  });
};
