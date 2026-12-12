import type { ChannelAssetConfig } from '@hyllahq/api-types/assetDeliveryContract';
import { queryOptions, useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/apiClient';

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
    queryFn: () => api.assetPreview.get({ workspace, id: entityId, channel, locale })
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
        queryClient.invalidateQueries({ queryKey: ['completeness'] })
      ])
  });
};

export const useSetLinkChannels = (workspace: string, entityId: string) => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (change: { link: string; channels: string[] }) =>
      api.assetLinkChannels.set({ workspace, id: entityId, ...change }),
    onSettled: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: ['entityAssets', workspace] }),
        queryClient.invalidateQueries({ queryKey: ['assetPreview', workspace] }),
        queryClient.invalidateQueries({ queryKey: ['history', workspace] }),
        queryClient.invalidateQueries({ queryKey: ['completeness'] })
      ])
  });
};
