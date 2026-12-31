import { useStructuralEdits } from '../changes/structuralEdits';
import type { ChannelAssetConfig } from '@hyllahq/api-types/assetDeliveryContract';
import { queryOptions, useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/apiClient';
import { invalidateAssetData, thumbnailRefreshInterval } from './assetCache';

export const channelAssetsQuery = (workspace: string, channel: string) =>
  queryOptions({
    queryKey: ['channelAssets', workspace, channel],
    queryFn: () => api.channelAssets.get({ workspace, channel })
  });

/** What a channel receives of a record's assets in a locale. */
export const assetPreviewQuery = (
  workspace: string,
  entityId: string,
  channel: string,
  locale: string
) =>
  queryOptions({
    queryKey: ['assetPreview', workspace, entityId, channel, locale],
    queryFn: () => api.assetPreview.get({ workspace, id: entityId, channel, locale }),
    refetchInterval: query =>
      thumbnailRefreshInterval(query.state.data?.items.map(item => item.asset))
  });

export const useSaveChannelAssets = (workspace: string, channel: string) => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (config: Omit<ChannelAssetConfig, 'channel'>) =>
      api.channelAssets.put({ workspace, channel, ...config }),
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: ['channelAssets', workspace] }),
        queryClient.invalidateQueries({ queryKey: ['assetPreview', workspace] }),
        queryClient.invalidateQueries({ queryKey: ['completeness'] }),
        // Public images can be the source of an attribute that a target requires
        queryClient.invalidateQueries({ queryKey: ['deliveries', workspace] })
      ])
  });
};

export const useSetLinkChannels = (workspace: string, entityId: string) => {
  const structural = useStructuralEdits();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (change: { link: string; channels: string[] }) => {
      if (structural)
        await structural.stage({
          kind: 'asset.channels',
          entity_id: entityId,
          link_id: change.link,
          channels: change.channels
        });
      else await api.assetLinkChannels.set({ workspace, id: entityId, ...change });
    },
    onSettled: () => (structural ? undefined : invalidateAssetData(queryClient, workspace))
  });
};
