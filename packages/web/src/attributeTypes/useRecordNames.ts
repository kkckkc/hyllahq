import { useQueries } from '@tanstack/react-query';
import { api } from '../lib/apiClient';
import type { NameResolvers } from './formatStoredValue';

/**
 * Loads the names of the records and assets that values on screen point at. A name that is not
 * loaded yet, or cannot be, is left to the caller to show as its id.
 */
export const useRecordNames = (
  workspace: string,
  ids: { entity: readonly string[]; asset: readonly string[] }
): NameResolvers => {
  const entityIds = [...new Set(ids.entity)];
  const assetIds = [...new Set(ids.asset)];
  const entities = useQueries({
    queries: entityIds.map(id => ({
      queryKey: ['entities', 'search', workspace, 'title', id],
      queryFn: () => api.entities.quickSearch({ workspace, q: id }),
      staleTime: 60_000,
      retry: false
    }))
  });
  const assets = useQueries({
    queries: assetIds.map(id => ({
      queryKey: ['assets', 'name', workspace, id],
      queryFn: () => api.assets.get({ workspace, id }),
      staleTime: 60_000,
      retry: false
    }))
  });
  const entityNames = new Map(
    entityIds.map((id, index) => [
      id,
      entities[index]?.data?.items.find(item => item.id === id)?.title
    ])
  );
  const assetNames = new Map(assetIds.map((id, index) => [id, assets[index]?.data?.name]));
  return {
    entity: id => entityNames.get(id),
    asset: id => assetNames.get(id)
  };
};
