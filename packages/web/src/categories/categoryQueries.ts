import { queryOptions } from '@tanstack/react-query';
import { api } from '../lib/apiClient';

export const categoryTreesQuery = (workspace: string) =>
  queryOptions({
    queryKey: ['categoryTrees', workspace],
    queryFn: () => api.categoryTrees.list({ workspace })
  });

export const categoriesQuery = (workspace: string, tree: string) =>
  queryOptions({
    queryKey: ['categories', workspace, tree],
    queryFn: () => api.categories.list({ workspace, tree })
  });
