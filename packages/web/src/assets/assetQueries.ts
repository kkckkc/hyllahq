import {
  ASSET_KINDS,
  ASSET_RIGHTS_FILTERS,
  ASSET_SORTS,
  type Asset,
  type AssetKind,
  type AssetLicence,
  type AssetRightsFilter,
  type AssetSort,
  type AssetSource
} from '@hyllahq/api-types/assetsContract';
import { keepPreviousData, queryOptions, useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/apiClient';
import { replaceAssetFile, uploadAsset } from './assetFiles';

export const ASSET_PAGE_SIZE = 60;

/** The filters of the asset library, as kept in the URL. */
export type AssetSearch = {
  q?: string;
  kind?: AssetKind;
  tags?: string[];
  /** Images with a link that has no alt text in this locale. */
  missingAlt?: string;
  rights?: AssetRightsFilter;
  sort?: AssetSort;
  page?: number;
};

export const validateAssetSearch = (search: Record<string, unknown>): AssetSearch => {
  const text = (key: string) =>
    typeof search[key] === 'string' && search[key] !== '' ? (search[key] as string) : undefined;
  const kind = ASSET_KINDS.find(candidate => candidate === search['kind']);
  const rights = ASSET_RIGHTS_FILTERS.find(candidate => candidate === search['rights']);
  const sort = ASSET_SORTS.find(candidate => candidate === search['sort']);
  const tags = Array.isArray(search['tags'])
    ? search['tags'].filter((tag): tag is string => typeof tag === 'string' && tag !== '')
    : [];
  const page = Number(search['page']);
  return {
    ...(text('q') ? { q: text('q') } : {}),
    ...(kind ? { kind } : {}),
    ...(tags.length > 0 ? { tags } : {}),
    ...(text('missingAlt') ? { missingAlt: text('missingAlt') } : {}),
    ...(rights ? { rights } : {}),
    ...(sort && sort !== 'recent' ? { sort } : {}),
    ...(Number.isInteger(page) && page > 1 ? { page } : {})
  };
};

export const assetsQuery = (workspace: string, search: AssetSearch) =>
  queryOptions({
    queryKey: ['assets', workspace, 'list', search],
    queryFn: () =>
      api.assets.list({
        workspace,
        q: search.q,
        kind: search.kind,
        tags: search.tags?.join(','),
        missing_alt_locale: search.missingAlt,
        rights: search.rights,
        sort: search.sort ?? 'recent',
        limit: ASSET_PAGE_SIZE,
        offset: ((search.page ?? 1) - 1) * ASSET_PAGE_SIZE
      }),
    placeholderData: keepPreviousData
  });

export const assetTagsQuery = (workspace: string) =>
  queryOptions({
    queryKey: ['assets', workspace, 'tags'],
    queryFn: () => api.assets.tags({ workspace })
  });

const useInvalidateAssets = (workspace: string) => {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: ['assets', workspace] });
};

export const useUploadAsset = (workspace: string) => {
  const invalidate = useInvalidateAssets(workspace);
  return useMutation({
    mutationFn: (file: File) => uploadAsset(workspace, file),
    onSettled: invalidate
  });
};

export const useReplaceAssetFile = (workspace: string) => {
  const invalidate = useInvalidateAssets(workspace);
  return useMutation({
    mutationFn: ({ id, file }: { id: string; file: File }) => replaceAssetFile(workspace, id, file),
    onSettled: invalidate
  });
};

export const useUpdateAsset = (workspace: string) => {
  const invalidate = useInvalidateAssets(workspace);
  return useMutation({
    mutationFn: (change: {
      id: string;
      name?: string;
      tags?: string[];
      source?: AssetSource;
      licence?: AssetLicence;
      licence_holder?: string | null;
      licence_note?: string | null;
      expires_at?: string | null;
    }) => api.assets.update({ workspace, ...change }),
    onSettled: invalidate
  });
};

export const useDeleteAsset = (workspace: string) => {
  const invalidate = useInvalidateAssets(workspace);
  return useMutation({
    mutationFn: (asset: Asset) => api.assets.delete({ workspace, id: asset.id }),
    onSettled: invalidate
  });
};
