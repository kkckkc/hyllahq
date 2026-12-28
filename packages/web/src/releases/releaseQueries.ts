import type { ReleaseSelectionInput } from '@hyllahq/api-types/releasesContract';
import {
  keepPreviousData,
  queryOptions,
  useMutation,
  useQuery,
  useQueryClient
} from '@tanstack/react-query';
import { channelsQuery } from '../channels/channelQueries';
import { PAGE } from '../channels/Pagination';
import { t } from '../i18n/i18n';
import { api } from '../lib/apiClient';
import { localesQuery } from '../locales/localeQueries';
import { useWorkspaceId } from '../workspaces/currentWorkspace';

const releaseKey = (workspace: string) => ['workspace-releases', workspace];

export const releaseQuery = (workspace: string, id: string) =>
  queryOptions({
    queryKey: [...releaseKey(workspace), id],
    queryFn: () => api.workspaceReleases.get({ workspace, id }),
    refetchInterval: 1000
  });

export const releaseIssuesQuery = (
  workspace: string,
  id: string,
  revision: number,
  offset: number
) =>
  queryOptions({
    queryKey: ['release-issues', workspace, id, revision, offset],
    queryFn: () => api.workspaceReleases.issues({ workspace, id, offset, limit: PAGE })
  });

export const releaseCriteriaQuery = (
  workspace: string,
  /** The version changes with what the criteria found */
  { id, version }: { id: string; version: string },
  offset = 0
) =>
  queryOptions({
    queryKey: ['release-criteria', workspace, id, version, offset],
    queryFn: () => api.workspaceReleases.criteria({ workspace, id, offset, limit: PAGE })
  });

/** How many products the criteria match now for each target; null asks nothing. */
export const useTargetMatches = (
  selection: ReleaseSelectionInput | null,
  targets: readonly string[]
) => {
  const workspace = useWorkspaceId();
  return useQuery({
    // Under the record searches, so that it is refreshed with them
    queryKey: ['entities', 'search', workspace, 'release', selection, targets],
    queryFn: () =>
      api.workspaceReleases.preview({ workspace, selection: selection!, targets: [...targets] }),
    enabled: selection !== null && targets.length > 0,
    placeholderData: keepPreviousData,
    retry: false
  });
};

type Input<Name extends 'create' | 'check'> = Omit<
  Parameters<(typeof api.workspaceReleases)[Name]>[0],
  'workspace'
>;

/** Refreshes the releases and what each channel shows of them. */
const useRefresh = () => {
  const workspace = useWorkspaceId();
  const client = useQueryClient();
  return () =>
    Promise.all([
      client.invalidateQueries({ queryKey: releaseKey(workspace) }),
      client.invalidateQueries({ queryKey: ['releases', workspace] })
    ]);
};

export const useCreateRelease = () => {
  const workspace = useWorkspaceId();
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (input: Input<'create'>) => api.workspaceReleases.create({ workspace, ...input }),
    onSuccess: () => void refresh()
  });
};

export const useCheckRelease = () => {
  const workspace = useWorkspaceId();
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (input: Input<'check'>) => api.workspaceReleases.check({ workspace, ...input }),
    onSuccess: refresh
  });
};

export const useReleaseAction = (id: string) => {
  const workspace = useWorkspaceId();
  const refresh = useRefresh();
  return useMutation({
    mutationFn: ({
      command,
      revision
    }: {
      command: 'confirm' | 'approve' | 'cancel' | 'retry';
      revision: number;
    }) => api.workspaceReleases[command]({ workspace, id, revision }),
    onSuccess: refresh
  });
};

/** Names a channel and locale the way people know them. */
export const usePlaceLabel = () => {
  const workspace = useWorkspaceId();
  const channels = useQuery(channelsQuery(workspace));
  const locales = useQuery(localesQuery(workspace));
  return ({ channel, locale }: { channel: string; locale: string }) =>
    [
      channels.data?.find(one => one.code === channel)?.label ?? channel,
      locale === ''
        ? t('channels.releaseNoLocale')
        : (locales.data?.find(one => one.code === locale)?.label ?? locale)
    ].join(' · ');
};
