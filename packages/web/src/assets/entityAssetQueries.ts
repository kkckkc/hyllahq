import type { LocaleFilePurpose } from '@hyllahq/api-types/assetsContract';
import { queryOptions, useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/apiClient';
import { deleteLocaleFile, setLocaleFile } from './assetFiles';

export const assetRolesQuery = (workspace: string) =>
  queryOptions({
    queryKey: ['assetRoles', workspace],
    queryFn: () => api.assetRoles.list({ workspace })
  });

/** The assets a record has: its own links and those it inherits, with what is hidden. */
export const entityAssetsQuery = (workspace: string, entityId: string) =>
  queryOptions({
    queryKey: ['entityAssets', workspace, entityId],
    queryFn: () => api.entityAssets.list({ workspace, id: entityId })
  });

export const assetUsageQuery = (workspace: string, assetId: string) =>
  queryOptions({
    queryKey: ['assets', workspace, 'usage', assetId],
    queryFn: () => api.assetUsage.list({ workspace, id: assetId })
  });

/**
 * Links and their alt text change what every record below has, what the library says about use,
 * history, and the completeness of the records.
 */
const useRefreshAfterLinks = (workspace: string) => {
  const queryClient = useQueryClient();
  return () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: ['entityAssets', workspace] }),
      queryClient.invalidateQueries({ queryKey: ['assets', workspace] }),
      queryClient.invalidateQueries({ queryKey: ['history', workspace] }),
      queryClient.invalidateQueries({ queryKey: ['values', workspace] }),
      queryClient.invalidateQueries({ queryKey: ['completeness'] })
    ]);
};

export const useLinkAsset = (workspace: string) => {
  const refresh = useRefreshAfterLinks(workspace);
  return useMutation({
    mutationFn: (link: { entityId: string; assetId: string; role: string }) =>
      api.entityAssets.link({
        workspace,
        id: link.entityId,
        asset_id: link.assetId,
        role: link.role
      }),
    onSettled: refresh
  });
};

export const useMoveLink = (workspace: string, entityId: string) => {
  const refresh = useRefreshAfterLinks(workspace);
  return useMutation({
    mutationFn: (change: { link: string; role: string }) =>
      api.entityAssets.update({ workspace, id: entityId, ...change }),
    onSettled: refresh
  });
};

export const useUnlink = (workspace: string, entityId: string) => {
  const refresh = useRefreshAfterLinks(workspace);
  return useMutation({
    mutationFn: (link: string) => api.entityAssets.unlink({ workspace, id: entityId, link }),
    onSettled: refresh
  });
};

export const useReorderLinks = (workspace: string, entityId: string) => {
  const refresh = useRefreshAfterLinks(workspace);
  return useMutation({
    mutationFn: (order: { role: string; links: string[] }) =>
      api.entityAssets.reorder({ workspace, id: entityId, ...order }),
    onSettled: refresh
  });
};

export const useHideLink = (workspace: string, entityId: string) => {
  const refresh = useRefreshAfterLinks(workspace);
  return useMutation({
    mutationFn: (change: { link: string; hidden: boolean }) =>
      change.hidden
        ? api.entityAssets.hide({ workspace, id: entityId, link: change.link })
        : api.entityAssets.show({ workspace, id: entityId, link: change.link }),
    onSettled: refresh
  });
};

export const useSetAlt = (workspace: string, entityId: string) => {
  const refresh = useRefreshAfterLinks(workspace);
  return useMutation({
    mutationFn: (change: { link: string; locale: string; text: string | null }) =>
      api.entityAssets.setAlt({ workspace, id: entityId, ...change }),
    onSettled: refresh
  });
};

export const useSetLocaleFile = (workspace: string) => {
  const refresh = useRefreshAfterLinks(workspace);
  return useMutation({
    mutationFn: (change: {
      assetId: string;
      purpose: LocaleFilePurpose;
      locale: string;
      file: File | null;
    }) =>
      change.file === null
        ? deleteLocaleFile(workspace, change.assetId, change.purpose, change.locale)
        : setLocaleFile(workspace, change.assetId, change.purpose, change.locale, change.file),
    onSettled: refresh
  });
};
