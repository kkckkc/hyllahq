import type { LiveSelection } from '@hyllahq/api-types/liveDelivery';
import { keepPreviousData, useQueries, useQuery } from '@tanstack/react-query';
import { channelsQuery } from '../channels/channelQueries';
import { deliveriesQuery } from '../channels/deliveryQueries';
import { api } from '../lib/apiClient';
import { useWorkspaceId } from '../workspaces/currentWorkspace';

const POLL_MS = 10_000;

/** The delivery targets of every channel, by channel. */
export const useChannelTargets = ({
  enabled = true,
  polled = false
}: {
  enabled?: boolean;
  /** Whether to look for deliveries that start and finish while it is open */
  polled?: boolean;
} = {}) => {
  const workspace = useWorkspaceId();
  const channels = useQuery({ ...channelsQuery(workspace), enabled });
  const targets = useQueries({
    queries: (channels.data ?? []).map(({ code }) => ({
      ...deliveriesQuery(workspace, code),
      enabled,
      refetchInterval: polled ? POLL_MS : (false as const)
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

/** How many products of the channel the criteria match now, for a target of the locale. */
export const useTargetPreview = (
  channel: string,
  locale: string,
  selection: LiveSelection | null
) => {
  const workspace = useWorkspaceId();
  return useQuery({
    // Under the record searches, so that it is refreshed with them
    queryKey: ['entities', 'search', workspace, 'target', channel, locale, selection],
    queryFn: () => api.deliveries.preview({ workspace, channel, locale, selection: selection! }),
    enabled: selection !== null,
    placeholderData: keepPreviousData,
    retry: false
  });
};
