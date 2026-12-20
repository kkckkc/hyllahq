import type { PublicationVersion } from '@hyllahq/api-types/workspacePublicationsContract';
import { queryOptions } from '@tanstack/react-query';
import { api } from '../lib/apiClient';
import { isInProgress } from './publicationFormat';

const POLL_MS = 2000;

/** Polls while a job works on a version, or an accepted one may be about to be applied. */
const pollWhile = (versions: readonly (PublicationVersion | null)[] | undefined) =>
  versions?.some(version => version !== null && isInProgress(version)) ? POLL_MS : false;

/** Every query about shared workspaces lives under this key, so one invalidation refreshes them. */
export const publicationsKey = (workspace: string) => ['workspace-publications', workspace];

export const publicationsQuery = (workspace: string) =>
  queryOptions({
    queryKey: [...publicationsKey(workspace), 'publications'],
    queryFn: () => api.publications.list({ workspace }),
    refetchInterval: query => pollWhile(query.state.data?.map(item => item.latest_version))
  });

export const subscriptionsQuery = (workspace: string) =>
  queryOptions({
    queryKey: [...publicationsKey(workspace), 'subscriptions'],
    queryFn: () => api.subscriptions.list({ workspace }),
    refetchInterval: query => pollWhile(query.state.data?.map(item => item.latest_version))
  });

export const publicationVersionsQuery = (
  workspace: string,
  side: 'publications' | 'subscriptions',
  id: string
) =>
  queryOptions({
    queryKey: [...publicationsKey(workspace), side, id, 'versions'],
    queryFn: () => api[side].versions({ workspace, id }),
    refetchInterval: query => pollWhile(query.state.data)
  });
