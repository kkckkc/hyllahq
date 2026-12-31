import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/apiClient';

/** Whether the user is told of what happens in a channel, and how to change that. */
export const useChannelWatch = (workspace: string, channel: string, enabled: boolean) => {
  const client = useQueryClient();
  const queryKey = ['release-watch', workspace, channel];
  const watch = useQuery({
    queryKey,
    queryFn: () => api.releases.rollback.watch({ workspace, channel }),
    enabled
  });
  const change = useMutation({
    mutationFn: (watching: boolean) =>
      api.releases.rollback.setWatch({ workspace, channel, watching }),
    onSuccess: data => client.setQueryData(queryKey, data)
  });
  return { watching: watch.data?.watching, change, error: watch.error ?? change.error };
};
