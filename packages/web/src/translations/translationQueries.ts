import type { TranslationQueueStatus } from '@hyllahq/api-types/translationsContract';
import { infiniteQueryOptions, queryOptions, useMutation } from '@tanstack/react-query';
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
  channel: string;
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
    mutationFn: ({ locale, entity_id, attribute_id, channel }: TranslationAddress) =>
      api.values.markCurrent({
        workspace,
        id: entity_id,
        attribute_id,
        locale,
        channel
      })
  });
};
