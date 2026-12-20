import {
  infiniteQueryOptions,
  queryOptions,
  useMutation,
  useQueryClient
} from '@tanstack/react-query';
import { api } from '../lib/apiClient';

export const damsQuery = (workspace: string) =>
  queryOptions({
    queryKey: ['dams', workspace],
    queryFn: () => api.dams.list({ workspace }),
    // Only an installation of plugins changes it
    staleTime: Number.POSITIVE_INFINITY
  });

export const damSearchQuery = (workspace: string, connector: string, q: string) =>
  infiniteQueryOptions({
    // Under the assets, so that linking one refreshes which are linked
    queryKey: ['assets', workspace, 'dam', connector, q],
    queryFn: ({ pageParam }) =>
      api.dams.search({ workspace, connector, q: q || undefined, cursor: pageParam }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: page => page.next_cursor ?? undefined
  });

export const useLinkDamAsset = (workspace: string) => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (item: { connector: string; externalId: string }) =>
      api.dams.link({ workspace, connector: item.connector, external_id: item.externalId }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['assets', workspace] })
  });
};
