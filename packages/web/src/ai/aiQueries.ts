import type { AiClassificationKind, AiProposalStatus } from '@hyllahq/api-types/aiContract';
import type { BulkSelectionInput } from '@hyllahq/api-types/bulkActionsContract';
import type { ContentKind } from '@hyllahq/api-types/channelsContract';
import { useState } from 'react';
import {
  infiniteQueryOptions,
  queryOptions,
  skipToken,
  useMutation,
  useQueryClient
} from '@tanstack/react-query';
import { invalidateAssetData } from '../assets/assetCache';
import { changeRequestsKey } from '../changes/changeRequestQueries';
import { api } from '../lib/apiClient';
import { transfersKey } from '../transfers/transferQueries';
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

type SuggestInput = {
  id: string;
  attribute_id: string;
  locale: string;
  catalog: string;
  channel: string;
  provider: string;
  instructions?: string;
};

/** Asks for a value as a stream, so the text a provider writes shows while it works. */
export const useSuggestValue = () => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  const [partial, setPartial] = useState('');
  const mutation = useMutation({
    mutationFn: async (input: SuggestInput) => {
      setPartial('');
      for await (const event of await api.extensions.suggestStream({ workspace, ...input })) {
        if (event.type === 'delta') setPartial(shown => shown + event.text);
        else return event.suggestion;
      }
      throw new Error('The suggestion ended without a result');
    },
    onSettled: () => {
      setPartial('');
      return queryClient.invalidateQueries({ queryKey: proposalsKey(workspace) });
    }
  });
  return { ...mutation, partial };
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
    // Accepting changes values, which the proposals are keyed under, or sends them for approval
    onSettled: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: ['values', workspace] }),
        queryClient.invalidateQueries({ queryKey: changeRequestsKey(workspace) })
      ])
  });
};

const classificationsKey = (workspace: string) => ['ai-classifications', workspace] as const;

/** The open classifications of one record. */
export const recordClassificationsQuery = (workspace: string, entityId: string) =>
  queryOptions({
    queryKey: [...classificationsKey(workspace), 'record', entityId],
    queryFn: () =>
      api.ai.listClassifications({ workspace, entity_id: entityId, status: 'proposed', limit: 100 })
  });

/** Every open classification the user may see, newest first, at least this confident. */
export const classificationQueueQuery = (workspace: string, minConfidence?: number) =>
  infiniteQueryOptions({
    queryKey: [...classificationsKey(workspace), 'queue', minConfidence ?? null],
    queryFn: ({ pageParam }) =>
      api.ai.listClassifications({
        workspace,
        status: 'proposed',
        limit: 50,
        ...(minConfidence === undefined ? {} : { min_confidence: minConfidence }),
        ...(pageParam === null ? {} : { cursor: pageParam })
      }),
    initialPageParam: null as string | null,
    getNextPageParam: page => page.next_cursor
  });

export type ClassifyOptions = {
  kinds: AiClassificationKind[];
  tree?: string;
  provider?: string;
  instructions?: string;
};

export const useClassify = () => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...options }: ClassifyOptions & { id: string }) =>
      api.ai.classify({ workspace, id, instructions: null, ...options }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: classificationsKey(workspace) })
  });
};

export const useClassifyMany = () => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ selection, ...options }: ClassifyOptions & { selection: BulkSelectionInput }) =>
      api.ai.classifyMany({ workspace, selection, instructions: null, ...options }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: transfersKey(workspace) })
  });
};

export const useReviewClassifications = () => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: {
      ids: string[];
      decision: 'accept' | 'reject';
      overwrite_stale?: boolean;
    }) => api.ai.reviewClassifications({ workspace, overwrite_stale: false, ...input }),
    // Accepting changes the categories or the family, and with it which values a record shows
    onSettled: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: classificationsKey(workspace) }),
        queryClient.invalidateQueries({ queryKey: ['entities'] }),
        queryClient.invalidateQueries({ queryKey: ['values', workspace] })
      ])
  });
};

export type ExtractOptions = {
  locale?: string;
  missing_only: boolean;
  instructions: string | null;
};

export const useExtract = () => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...options }: ExtractOptions & { id: string }) =>
      api.ai.extract({ workspace, id, ...options }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: proposalsKey(workspace) })
  });
};

export const useExtractMany = () => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ selection, ...options }: ExtractOptions & { selection: BulkSelectionInput }) =>
      api.ai.extractMany({ workspace, selection, ...options }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: transfersKey(workspace) })
  });
};

// Tag proposals are keyed under the assets, so that a change to an asset refreshes them
const tagProposalsKey = (workspace: string) => ['assets', workspace, 'ai-tags'] as const;

/** The open tag proposals of one asset. */
export const assetTagProposalsQuery = (workspace: string, assetId: string) =>
  queryOptions({
    queryKey: [...tagProposalsKey(workspace), assetId],
    queryFn: () =>
      api.ai.listTagProposals({ workspace, asset_id: assetId, status: 'proposed', limit: 100 })
  });

/** Every open tag proposal of the workspace, newest first. */
export const tagQueueQuery = (workspace: string) =>
  infiniteQueryOptions({
    queryKey: [...tagProposalsKey(workspace), 'queue'],
    queryFn: ({ pageParam }) =>
      api.ai.listTagProposals({
        workspace,
        status: 'proposed',
        limit: 50,
        ...(pageParam === null ? {} : { cursor: pageParam })
      }),
    initialPageParam: null as string | null,
    getNextPageParam: page => page.next_cursor
  });

export const useSuggestTags = () => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.ai.suggestTags({ workspace, id }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: tagProposalsKey(workspace) })
  });
};

export const useSuggestTagsMany = () => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (assetIds: string[]) => api.ai.suggestTagsMany({ workspace, asset_ids: assetIds }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: transfersKey(workspace) })
  });
};

export const useReviewTags = () => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { ids: string[]; decision: 'accept' | 'reject' }) =>
      api.ai.reviewTagProposals({ workspace, ...input }),
    // Accepting changes the tags of assets
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['assets', workspace] })
  });
};

// Alt text proposals are keyed under the assets of the record, so that a change to them refreshes the proposals
const altProposalsKey = (workspace: string, entityId: string) =>
  ['entityAssets', workspace, entityId, 'ai-alt'] as const;

/** The open alt text proposals of the image links a record has itself. */
export const entityAltProposalsQuery = (workspace: string, entityId: string) =>
  queryOptions({
    queryKey: altProposalsKey(workspace, entityId),
    queryFn: () => api.ai.listAltProposals({ workspace, id: entityId })
  });

export const useSuggestAlt = (entityId: string) => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { link: string; locale: string }) =>
      api.ai.suggestAlt({ workspace, id: entityId, ...input }),
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: altProposalsKey(workspace, entityId) })
  });
};

export const useReviewAlt = (entityId: string) => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: {
      link: string;
      locale: string;
      proposal: string;
      decision: 'accept' | 'reject';
      /** What an accepted text is set on: the link, or the image as its default */
      target?: 'link' | 'asset';
    }) => api.ai.reviewAltProposal({ workspace, id: entityId, ...input }),
    // Accepting changes the alt text of the link or image, and what depends on it
    onSettled: () => invalidateAssetData(queryClient, workspace)
  });
};

// Keyed under the assets, so that a change to an asset refreshes them
const defaultAltProposalsKey = (workspace: string, assetId: string) =>
  ['assets', workspace, 'ai-alt', assetId] as const;

/** The open proposals for the default alt text of an image. */
export const assetAltProposalsQuery = (workspace: string, assetId: string) =>
  queryOptions({
    queryKey: defaultAltProposalsKey(workspace, assetId),
    queryFn: () => api.ai.listDefaultAltProposals({ workspace, id: assetId })
  });

export const useSuggestDefaultAlt = () => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { id: string; locale: string }) =>
      api.ai.suggestDefaultAlt({ workspace, ...input }),
    onSettled: (_data, _error, { id }) =>
      queryClient.invalidateQueries({ queryKey: defaultAltProposalsKey(workspace, id) })
  });
};

export const useReviewDefaultAlt = () => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: {
      id: string;
      locale: string;
      proposal: string;
      decision: 'accept' | 'reject';
    }) => api.ai.reviewDefaultAltProposal({ workspace, ...input }),
    // Accepting changes what every record linking the image shows
    onSettled: () => invalidateAssetData(queryClient, workspace)
  });
};

/** The records whose empty content is filled, and where. */
export type ContentFill = {
  selection: BulkSelectionInput;
  channel: string;
  locale: string;
  /** Whether a value shown through a fallback counts as a value */
  keep_fallbacks: boolean;
};

/** How many values are empty, per content type of the channel. */
export const contentCountQuery = (workspace: string, fill: ContentFill | null) =>
  queryOptions({
    // Under the values, so that a change to a value or a suggestion counts again
    queryKey: [...proposalsKey(workspace), 'content-count', fill],
    // A job may have stored suggestions since
    staleTime: 0,
    queryFn: fill ? () => api.ai.countContent({ workspace, ...fill }) : skipToken
  });

/** Generates a few values without storing them; `of` says what they were made for. */
export const useSampleContent = () => {
  const workspace = useWorkspaceId();
  return useMutation({
    mutationFn: async ({
      of,
      ...input
    }: ContentFill & { kinds: ContentKind[]; offset: number; of: string }) => ({
      of,
      ...(await api.ai.sampleContent({ workspace, ...input }))
    })
  });
};

export const useFillContent = () => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ keep_fallbacks, ...input }: ContentFill & { kinds: ContentKind[] }) =>
      api.ai.generateContent({ workspace, ...input, fill: { keep_fallbacks } }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: transfersKey(workspace) })
  });
};
