import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/apiClient';
import { useWorkspaceId } from '../workspaces/currentWorkspace';

type ChannelsApi = typeof api.channels;
export type NewChannel = Omit<Parameters<ChannelsApi['create']>[0], 'workspace'>;
export type ChannelChange = Omit<Parameters<ChannelsApi['update']>[0], 'workspace' | 'channel'>;

/** What a channel sends also decides its figures and what is asked of a record. */
const useRefreshChannels = () => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  return () =>
    Promise.all(
      [
        ['channels'],
        ['catalogs'],
        ['entities', 'search'],
        ['completeness'],
        ['home', workspace],
        ['channelIssues', workspace],
        // The targets of a channel follow the names of its fields
        ['deliveries', workspace],
        ['values', workspace, 'readiness']
      ].map(queryKey => queryClient.invalidateQueries({ queryKey }))
    );
};

/** Changes some of the settings of a channel. What is left out is kept. */
export const useSaveChannel = (channel: string, onSaved: () => void) => {
  const workspace = useWorkspaceId();
  const refresh = useRefreshChannels();
  return useMutation({
    mutationFn: (change: ChannelChange) => api.channels.update({ workspace, channel, ...change }),
    onSuccess: async () => {
      await refresh();
      onSaved();
    }
  });
};

export const useCreateChannel = (onCreated: (code: string) => void) => {
  const workspace = useWorkspaceId();
  const refresh = useRefreshChannels();
  return useMutation({
    mutationFn: (channel: NewChannel) => api.channels.create({ workspace, ...channel }),
    onSuccess: async ({ code }) => {
      await refresh();
      onCreated(code);
    }
  });
};
