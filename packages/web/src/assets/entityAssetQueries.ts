import { useStructuralEdits } from '../changes/structuralEdits';
import type { LocaleFilePurpose } from '@hyllahq/api-types/assetsContract';
import { queryOptions, useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/apiClient';
import { invalidateAssetData, thumbnailRefreshInterval } from './assetCache';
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
    queryFn: () => api.entityAssets.list({ workspace, id: entityId }),
    refetchInterval: query => thumbnailRefreshInterval(query.state.data?.map(item => item.asset))
  });

export const assetUsageQuery = (workspace: string, assetId: string) =>
  queryOptions({
    queryKey: ['assets', workspace, 'usage', assetId],
    queryFn: () => api.assetUsage.list({ workspace, id: assetId })
  });

/**
 * Links and their alt text change what every record below has and what channels receive, what the
 * library says about use, history, and the completeness of the records.
 */
const useRefreshAfterLinks = (workspace: string) => {
  const queryClient = useQueryClient();
  return () => invalidateAssetData(queryClient, workspace);
};

export const useLinkAsset = (workspace: string) => {
  const structural = useStructuralEdits();
  const refresh = useRefreshAfterLinks(workspace);
  return useMutation({
    mutationFn: async (link: { entityId: string; assetId: string; role: string }) => {
      if (structural)
        await structural.stage({
          kind: 'asset.link',
          entity_id: link.entityId,
          asset_id: link.assetId,
          role: link.role,
          link_id: crypto.randomUUID()
        });
      else
        await api.entityAssets.link({
          workspace,
          id: link.entityId,
          asset_id: link.assetId,
          role: link.role
        });
    },
    onSettled: structural ? undefined : refresh
  });
};

export const useMoveLink = (workspace: string, entityId: string) => {
  const structural = useStructuralEdits();
  const refresh = useRefreshAfterLinks(workspace);
  return useMutation({
    mutationFn: async (change: { link: string; role: string }) => {
      if (structural)
        await structural.stage({
          kind: 'asset.move',
          entity_id: entityId,
          link_id: change.link,
          role: change.role
        });
      else await api.entityAssets.update({ workspace, id: entityId, ...change });
    },
    onSettled: structural ? undefined : refresh
  });
};

export const useUnlink = (workspace: string, entityId: string) => {
  const structural = useStructuralEdits();
  const refresh = useRefreshAfterLinks(workspace);
  return useMutation({
    mutationFn: async (link: string) => {
      if (structural)
        await structural.stage({ kind: 'asset.unlink', entity_id: entityId, link_id: link });
      else await api.entityAssets.unlink({ workspace, id: entityId, link });
    },
    onSettled: structural ? undefined : refresh
  });
};

export const useReorderLinks = (workspace: string, entityId: string) => {
  const structural = useStructuralEdits();
  const refresh = useRefreshAfterLinks(workspace);
  return useMutation({
    mutationFn: async (order: { role: string; links: string[] }) => {
      if (structural)
        await structural.stage({ kind: 'asset.order', entity_id: entityId, ...order });
      else await api.entityAssets.reorder({ workspace, id: entityId, ...order });
    },
    onSettled: structural ? undefined : refresh
  });
};

export const useHideLink = (workspace: string, entityId: string) => {
  const structural = useStructuralEdits();
  const refresh = useRefreshAfterLinks(workspace);
  return useMutation({
    mutationFn: async (change: { link: string; hidden: boolean }) => {
      if (structural)
        await structural.stage({
          kind: 'asset.hide',
          entity_id: entityId,
          link_id: change.link,
          hidden: change.hidden
        });
      else if (change.hidden)
        await api.entityAssets.hide({ workspace, id: entityId, link: change.link });
      else await api.entityAssets.show({ workspace, id: entityId, link: change.link });
    },
    onSettled: structural ? undefined : refresh
  });
};

export const useSetAlt = (workspace: string, entityId: string) => {
  const structural = useStructuralEdits();
  const refresh = useRefreshAfterLinks(workspace);
  return useMutation({
    mutationFn: async (change: { link: string; locale: string; text: string | null }) => {
      if (structural)
        await structural.stage({
          kind: 'asset.alt',
          entity_id: entityId,
          link_id: change.link,
          locale: change.locale,
          text: change.text
        });
      else await api.entityAssets.setAlt({ workspace, id: entityId, ...change });
    },
    onSettled: structural ? undefined : refresh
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
