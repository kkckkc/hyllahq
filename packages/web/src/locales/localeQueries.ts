import { queryOptions, useQuery } from '@tanstack/react-query';
import { api } from '../lib/apiClient';
import { useWorkspaceId } from '../workspaces/currentWorkspace';

export const localesQuery = (workspace: string) =>
  queryOptions({
    queryKey: ['locales', workspace],
    queryFn: () => api.locales.list({ workspace })
  });

/**
 * The locale that the names of the data model are written in; null in a workspace without locales,
 * undefined until it is known.
 */
export const useModelLanguage = (): string | null | undefined => {
  const { data } = useQuery(localesQuery(useWorkspaceId()));
  return data && (data.find(locale => locale.is_model_language)?.code ?? null);
};
