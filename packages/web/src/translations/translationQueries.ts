import type { TranslationQueueStatus } from '@hyllahq/api-types/translationsContract';
import {
  infiniteQueryOptions,
  queryOptions,
  useMutation,
  useQueryClient
} from '@tanstack/react-query';
import { api } from '../lib/apiClient';
import { useWorkspaceId } from '../workspaces/currentWorkspace';

/** Every translation query lives under this key, so one invalidation refreshes them all. */
export const translationsKey = (workspace: string) => ['translations', workspace] as const;

export const TRANSLATION_PAGE_SIZE = 50;

export const translationLanguagesQuery = (workspace: string) =>
  queryOptions({
    queryKey: [...translationsKey(workspace), 'summary'],
    queryFn: () => api.translations.summary({ workspace })
  });

export const translationQueueQuery = (
  workspace: string,
  locale: string | undefined,
  status: TranslationQueueStatus
) =>
  infiniteQueryOptions({
    queryKey: [...translationsKey(workspace), 'queue', locale ?? null, status],
    queryFn: ({ pageParam }) =>
      api.translations.queue({
        workspace,
        locale: locale!,
        status,
        limit: TRANSLATION_PAGE_SIZE,
        ...(pageParam === null ? {} : { cursor: pageParam })
      }),
    initialPageParam: null as string | null,
    getNextPageParam: page => page.next_cursor,
    enabled: locale !== undefined
  });

export type TranslationAddress = {
  locale: string;
  entity_id: string;
  attribute_id: string;
  catalog: string;
  channel: string;
};

/** The glossary terms and earlier translations that help translating a value. */
export const translationAssistanceQuery = (
  workspace: string,
  { locale, entity_id, attribute_id, catalog, channel }: TranslationAddress
) =>
  queryOptions({
    queryKey: [
      ...translationsKey(workspace),
      'assistance',
      locale,
      entity_id,
      attribute_id,
      catalog,
      channel
    ],
    queryFn: () =>
      api.translations.assistance({ workspace, locale, entity_id, attribute_id, catalog, channel })
  });

/** Translates one value now with a sandboxed service; nothing is saved. */
export const useSuggestTranslation = () => {
  const workspace = useWorkspaceId();
  return useMutation({
    mutationFn: ({ service, ...address }: TranslationAddress & { service: string }) =>
      api.translations.suggest({ workspace, service, ...address })
  });
};

/** Saves a translation, or submits it for review when the language needs it. */
export const useSaveTranslation = () => {
  const workspace = useWorkspaceId();
  return useMutation({
    mutationFn: (input: TranslationAddress & { value: unknown }) =>
      api.translations.save({ workspace, ...input })
  });
};

/** Confirms that an outdated translation still holds for the changed source. */
export const useMarkCurrent = () => {
  const workspace = useWorkspaceId();
  return useMutation({
    mutationFn: ({ locale, entity_id, attribute_id, catalog, channel }: TranslationAddress) =>
      api.values.markCurrent({
        workspace,
        id: entity_id,
        attribute_id,
        locale,
        catalog,
        channel
      })
  });
};

/** The translation services plugins add; empty when there are none. */
export const translationServicesQuery = (workspace: string) =>
  queryOptions({
    queryKey: [...translationsKey(workspace), 'services'],
    queryFn: () => api.translations.services({ workspace }),
    staleTime: Number.POSITIVE_INFINITY
  });

/** How often jobs a service is working on are read again while they are shown. */
const JOB_REFRESH_MS = 15_000;

export const translationJobsQuery = (workspace: string, locale: string | undefined) =>
  queryOptions({
    queryKey: [...translationsKey(workspace), 'jobs', locale ?? null],
    queryFn: () => api.translations.jobs({ workspace, locale: locale!, limit: 10 }),
    enabled: locale !== undefined,
    refetchInterval: query =>
      query.state.data?.items.some(job => job.status === 'sending' || job.status === 'in_progress')
        ? JOB_REFRESH_MS
        : false
  });

/** Where the latest translation a service returned for a value came from. */
export const translationProvenanceQuery = (
  workspace: string,
  { locale, entity_id, attribute_id, catalog, channel }: TranslationAddress
) =>
  queryOptions({
    queryKey: [
      ...translationsKey(workspace),
      'provenance',
      entity_id,
      attribute_id,
      locale,
      catalog,
      channel
    ],
    queryFn: () =>
      api.translations.provenance({ workspace, entity_id, attribute_id, locale, catalog, channel })
  });

/** Sends the values still to translate into a language to a translation service. */
export const useSendTranslationJob = () => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: {
      locale: string;
      service: string;
      name?: string;
      entity_type_id?: string;
    }) => api.translations.sendJob({ workspace, ...input }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: translationsKey(workspace) })
  });
};

/** Asks the service for a job now, or cancels it. */
export const useTranslationJobAction = () => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, action }: { id: string; action: 'check' | 'cancel' }) =>
      action === 'check'
        ? api.translations.checkJob({ workspace, id })
        : api.translations.cancelJob({ workspace, id }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: translationsKey(workspace) })
  });
};
