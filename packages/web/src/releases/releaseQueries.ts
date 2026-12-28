import type {
  ReleaseIssueKind,
  WorkspaceRelease
} from '@hyllahq/api-types/workspaceReleasesContract';
import type {
  PublicationOptions,
  ReleaseSelectionInput
} from '@hyllahq/api-types/releasesContract';
import {
  infiniteQueryOptions,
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

const LISTED = 25;

/** The releases of the workspace, or those that include a channel, newest first. */
export const releasesQuery = (workspace: string, channel?: string, limit = LISTED) =>
  infiniteQueryOptions({
    queryKey: [...releaseKey(workspace), 'list', channel, limit],
    initialPageParam: 0,
    queryFn: ({ pageParam: offset }) =>
      api.workspaceReleases.list({ workspace, channel, offset, limit }),
    getNextPageParam: (last, _pages, offset) =>
      last.length === limit ? offset + limit : undefined,
    refetchInterval: 5000
  });

/** What is live in a channel for each locale, and what is to be sent next. */
export const currentReleasesQuery = (workspace: string, channel: string) =>
  queryOptions({
    queryKey: ['releases', workspace, channel, 'current'],
    queryFn: () => api.releases.current({ workspace, channel }),
    refetchInterval: 5000
  });

/** Whether a job is at work on it, so that it soon looks different. */
const isMoving = ({ state, channels }: WorkspaceRelease) =>
  state === null
    ? channels.some(({ status }) => status === 'queued' || status === 'capturing')
    : ['checking', 'confirming', 'scheduled', 'publishing'].includes(state);

export const releaseQuery = (workspace: string, id: string) =>
  queryOptions({
    queryKey: [...releaseKey(workspace), 'one', id],
    queryFn: () => api.workspaceReleases.get({ workspace, id }),
    refetchInterval: ({ state: { data } }) => (data && !isMoving(data) ? 5000 : 1000)
  });

export const releaseIssuesQuery = (
  workspace: string,
  id: string,
  revision: number,
  kind: ReleaseIssueKind,
  offset: number
) =>
  queryOptions({
    queryKey: ['release-issues', workspace, id, revision, kind, offset],
    queryFn: () => api.workspaceReleases.issues({ workspace, id, kind, offset, limit: PAGE }),
    placeholderData: keepPreviousData
  });

export const releaseChangesQuery = (
  workspace: string,
  id: string,
  revision: number,
  offset: number
) =>
  queryOptions({
    queryKey: ['release-changes', workspace, id, revision, offset],
    queryFn: () => api.workspaceReleases.changes({ workspace, id, offset, limit: PAGE }),
    placeholderData: keepPreviousData
  });

/** What a rollback does on each of its targets. */
export const rollbackDetailsQuery = (workspace: string, id: string, offset: number) =>
  queryOptions({
    queryKey: ['rollback-details', workspace, id, offset],
    queryFn: () => api.workspaceReleases.rollback.details({ workspace, id, offset, limit: PAGE }),
    placeholderData: keepPreviousData
  });

/** What a release would hold and hold back if it was made now; null asks nothing. */
export const useReleaseForecast = (
  selection: ReleaseSelectionInput | null,
  { targets, exclusions, action }: PublicationOptions,
  offset: number
) => {
  const workspace = useWorkspaceId();
  const asked = { targets, exclusions, action, offset, limit: PAGE };
  return useQuery({
    // Under the record searches, so that it is refreshed with them
    queryKey: ['entities', 'search', workspace, 'release-forecast', selection, asked],
    queryFn: () => api.workspaceReleases.forecast({ workspace, selection: selection!, ...asked }),
    enabled: selection !== null && targets.length > 0,
    placeholderData: keepPreviousData,
    retry: false
  });
};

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
export const useRefreshReleases = () => {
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
  const refresh = useRefreshReleases();
  return useMutation({
    mutationFn: (input: Input<'create'>) => api.workspaceReleases.create({ workspace, ...input }),
    onSuccess: () => void refresh()
  });
};

export const useCheckRelease = () => {
  const workspace = useWorkspaceId();
  const refresh = useRefreshReleases();
  return useMutation({
    mutationFn: (input: Input<'check'>) => api.workspaceReleases.check({ workspace, ...input }),
    onSuccess: refresh
  });
};

export const useReleaseAction = (id: string) => {
  const workspace = useWorkspaceId();
  const refresh = useRefreshReleases();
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
