import { queryOptions } from '@tanstack/react-query';
import { api } from '../lib/apiClient';

export const glossaryQuery = (workspace: string) =>
  queryOptions({
    queryKey: ['glossary', workspace],
    queryFn: () => api.glossary.list({ workspace })
  });
