import { keepPreviousData, queryOptions, useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/apiClient';
import { saveFile } from '../transfers/transferDraft';

export const deliveriesQuery = (workspace: string, channel: string) =>
  queryOptions({
    queryKey: ['deliveries', workspace, channel],
    queryFn: () => api.deliveries.list({ workspace, channel }),
    // Runs start and finish while the panel is open
    refetchInterval: 5000
  });

/** The methods the installation can deliver by. */
export const deliveryMethodsQuery = (workspace: string) =>
  queryOptions({
    queryKey: ['delivery-methods', workspace],
    queryFn: () => api.deliveries.methods({ workspace }),
    staleTime: Number.POSITIVE_INFINITY
  });

/** The targets of every channel that wait for someone to choose what they follow. */
export const undecidedTargetsQuery = (workspace: string) =>
  queryOptions({
    // Null where the others have a channel
    queryKey: ['deliveries', workspace, null, 'undecided'],
    queryFn: () => api.deliveries.undecided({ workspace })
  });

export const deliveryRunsQuery = (workspace: string, channel: string, id: string) =>
  queryOptions({
    queryKey: ['deliveries', workspace, channel, id, 'runs'],
    queryFn: () => api.deliveries.runs.list({ workspace, channel, id, limit: 20 }),
    refetchInterval: 5000
  });

/** The deliveries to all targets of a channel. */
export const channelRunsQuery = (
  workspace: string,
  channel: string,
  offset: number,
  limit: number
) =>
  queryOptions({
    queryKey: ['deliveries', workspace, channel, null, 'runs', offset, limit],
    queryFn: () => api.deliveries.channelRuns({ workspace, channel, offset, limit }),
    placeholderData: keepPreviousData,
    refetchInterval: 5000
  });

/** What a paused channel holds back. */
export const channelWaitingQuery = (workspace: string, channel: string) =>
  queryOptions({
    queryKey: ['deliveries', workspace, channel, null, 'waiting'],
    queryFn: () => api.deliveries.waiting({ workspace, channel }),
    refetchInterval: 5000
  });

export const deliveryRejectionsQuery = (
  workspace: string,
  channel: string,
  id: string,
  run: string,
  offset: number
) =>
  queryOptions({
    queryKey: ['deliveries', workspace, channel, id, 'runs', run, 'rejections', offset],
    queryFn: () =>
      api.deliveries.runs.rejections({ workspace, channel, id, run, offset, limit: 50 })
  });

/** The attributes of a product type, asked of Amazon with the saved target; idle without one. */
export const amazonProductTypeQuery = (
  workspace: string,
  channel: string,
  id: string | null,
  productType: string
) =>
  queryOptions({
    queryKey: ['deliveries', workspace, channel, id, 'amazon', productType],
    queryFn: () =>
      api.deliveries.amazonProductType({
        workspace,
        channel,
        id: id!,
        product_type: productType
      }),
    enabled: id !== null,
    retry: false
  });

export const useDeliveryMutations = (workspace: string, channel: string) => {
  const queryClient = useQueryClient();
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['deliveries', workspace] });
  return {
    run: useMutation({
      mutationFn: ({
        id,
        releaseId,
        everything,
        uploadAssets
      }: {
        id: string;
        releaseId?: string;
        /** Sends a target that gets only changes all of it once more */
        everything?: boolean;
        /** Uploads the files of assets once more, without data */
        uploadAssets?: boolean;
      }) =>
        api.deliveries.run({
          workspace,
          channel,
          id,
          release_id: releaseId,
          everything,
          upload_assets: uploadAssets
        }),
      onSuccess: refresh
    }),
    remove: useMutation({
      mutationFn: (id: string) => api.deliveries.delete({ workspace, channel, id }),
      onSuccess: refresh
    }),
    toggle: useMutation({
      mutationFn: (target: { id: string; enabled: boolean }) =>
        api.deliveries.update({ workspace, channel, id: target.id, enabled: target.enabled }),
      onSuccess: refresh
    }),
    respond: useMutation({
      mutationFn: ({ id, file }: { id: string; file: File }) =>
        api.deliveries.responses({ workspace, channel, id, file }),
      // Responses change what records are rejected for
      onSuccess: () => queryClient.invalidateQueries({ queryKey: ['values', workspace] })
    }),
    download: useMutation({
      mutationFn: async (target: { id: string; run: string }) => {
        const file = await api.deliveries.runs.download({
          workspace,
          channel,
          id: target.id,
          run: target.run
        });
        saveFile(file, file.name || 'delivery');
      }
    })
  };
};
