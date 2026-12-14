import type { AiProposalStatus } from '@hyllahq/api-types/aiContract';
import {
  infiniteQueryOptions,
  queryOptions,
  useMutation,
  useQueryClient
} from '@tanstack/react-query';
import { api } from '../lib/apiClient';
import { useWorkspaceId } from '../workspaces/currentWorkspace';

export const aiStatusQuery = (workspace: string) =>
  queryOptions({
    queryKey: ['ai', workspace, 'status'],
    queryFn: () => api.ai.status({ workspace })
  });

export const aiConfigQuery = (workspace: string) =>
  queryOptions({
    queryKey: ['ai', workspace, 'config'],
    queryFn: () => api.ai.getConfig({ workspace })
  });

// Proposals are keyed under the values, so that a change to a value refreshes what is stale
const proposalsKey = (workspace: string) => ['values', workspace, 'ai-proposals'] as const;

/** The proposals on one record, of one attribute when given. */
export const recordProposalsQuery = (
  workspace: string,
  entityId: string,
  status: AiProposalStatus = 'proposed',
  attributeId?: string
) =>
  queryOptions({
    queryKey: [...proposalsKey(workspace), entityId, status, attributeId ?? null],
    queryFn: () =>
      api.ai.listProposals({
        workspace,
        entity_id: entityId,
        status,
        limit: 100,
        ...(attributeId === undefined ? {} : { attribute_id: attributeId })
      })
  });

/** Every open proposal of the workspace the user may read, newest first. */
export const proposalQueueQuery = (workspace: string) =>
  infiniteQueryOptions({
    queryKey: [...proposalsKey(workspace), 'queue'],
    queryFn: ({ pageParam }) =>
      api.ai.listProposals({
        workspace,
        status: 'proposed',
        limit: 50,
        ...(pageParam === null ? {} : { cursor: pageParam })
      }),
    initialPageParam: null as string | null,
    getNextPageParam: page => page.next_cursor
  });

export const useSuggestValue = () => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: {
      id: string;
      attribute_id: string;
      locale: string;
      channel: string;
      provider: string;
      instructions?: string;
    }) => api.extensions.suggest({ workspace, ...input }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: proposalsKey(workspace) })
  });
};

export const useReviewProposals = () => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: {
      ids: string[];
      decision: 'accept' | 'reject';
      overwrite_stale?: boolean;
    }) => api.ai.reviewProposals({ workspace, overwrite_stale: false, ...input }),
    // Accepting changes values, which the proposals are keyed under
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['values', workspace] })
  });
};
