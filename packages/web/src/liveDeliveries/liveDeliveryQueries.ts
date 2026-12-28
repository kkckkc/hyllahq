import type { LiveDelivery, LiveSelection } from '@hyllahq/api-types/liveDeliveriesContract';
import {
  keepPreviousData,
  queryOptions,
  useMutation,
  useQueries,
  useQuery,
  useQueryClient
} from '@tanstack/react-query';
import { channelsQuery } from '../channels/channelQueries';
import { deliveriesQuery } from '../channels/deliveryQueries';
import { api } from '../lib/apiClient';
import { useWorkspaceId } from '../workspaces/currentWorkspace';

export const liveDeliveriesKey = (workspace: string) => ['live-deliveries', workspace];

/** Those that reach a channel, or all of them. */
export const liveDeliveriesQuery = (workspace: string, channel?: string) =>
  queryOptions({
    queryKey: [...liveDeliveriesKey(workspace), 'list', channel],
    queryFn: () => api.liveDeliveries.list({ workspace, channel }),
    // Runs start and finish while it is open
    refetchInterval: 5000
  });

export const liveDeliveryQuery = (workspace: string, id: string) =>
  queryOptions({
    queryKey: [...liveDeliveriesKey(workspace), 'one', id],
    queryFn: () => api.liveDeliveries.get({ workspace, id }),
    refetchInterval: 5000
  });

/** The delivery targets of every channel, by channel. */
export const useChannelTargets = (enabled = true) => {
  const workspace = useWorkspaceId();
  const channels = useQuery({ ...channelsQuery(workspace), enabled });
  const targets = useQueries({
    queries: (channels.data ?? []).map(({ code }) => ({
      ...deliveriesQuery(workspace, code),
      enabled,
      refetchInterval: false as const
    }))
  });
  return {
    error: channels.error ?? targets.find(query => query.error)?.error ?? null,
    loaded: channels.data !== undefined && targets.every(query => query.data !== undefined),
    channels: (channels.data ?? []).map((channel, index) => ({
      channel,
      targets: targets[index]?.data ?? []
    }))
  };
};

/** How many products the criteria match now for each target. */
export const useLivePreview = (selection: LiveSelection | null, targets: readonly string[]) => {
  const workspace = useWorkspaceId();
  return useQuery({
    // Under the record searches, so that it is refreshed with them
    queryKey: ['entities', 'search', workspace, 'live-delivery', selection, targets],
    queryFn: () =>
      api.liveDeliveries.preview({ workspace, selection: selection!, targets: [...targets] }),
    enabled: selection !== null && targets.length > 0,
    placeholderData: keepPreviousData,
    retry: false
  });
};

export type LiveDeliverySettings = Pick<
  LiveDelivery,
  'name' | 'selection' | 'when_unmatched' | 'recurrence' | 'run_unchanged'
> & { targets: string[] };

const useRefresh = () => {
  const workspace = useWorkspaceId();
  const client = useQueryClient();
  return () =>
    Promise.all([
      client.invalidateQueries({ queryKey: liveDeliveriesKey(workspace) }),
      // Targets tell which live delivery they belong to
      client.invalidateQueries({ queryKey: ['deliveries', workspace] })
    ]);
};

export const useSaveLiveDelivery = (
  id: string | undefined,
  onSaved: (delivery: LiveDelivery) => void
) => {
  const workspace = useWorkspaceId();
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (settings: LiveDeliverySettings) =>
      id === undefined
        ? api.liveDeliveries.create({ workspace, ...settings })
        : api.liveDeliveries.update({ workspace, id, ...settings }),
    onSuccess: async delivery => {
      await refresh();
      onSaved(delivery);
    }
  });
};

export const useLiveDeliveryAction = (id: string) => {
  const workspace = useWorkspaceId();
  const refresh = useRefresh();
  return useMutation({
    mutationFn: async (action: 'pause' | 'resume' | 'run') => {
      await api.liveDeliveries[action]({ workspace, id });
    },
    onSuccess: refresh
  });
};

export const useDeleteLiveDelivery = (id: string, onDeleted: () => Promise<void>) => {
  const workspace = useWorkspaceId();
  const client = useQueryClient();
  const refresh = useRefresh();
  return useMutation({
    mutationFn: () => api.liveDeliveries.delete({ workspace, id }),
    onSuccess: async () => {
      // Its page is left first, as there is nothing to read there any more
      await onDeleted();
      client.removeQueries({ queryKey: liveDeliveryQuery(workspace, id).queryKey });
      await refresh();
    }
  });
};
