import { queryOptions } from '@tanstack/react-query';
import { WORKSPACE } from '../attributes/attributeQueries';
import { api } from '../lib/apiClient';

export const categoryTreesQuery = queryOptions({
  queryKey: ['categoryTrees', WORKSPACE],
  queryFn: () => api.categoryTrees.list({ workspace: WORKSPACE })
});

export const categoriesQuery = (tree: string) =>
  queryOptions({
    queryKey: ['categories', WORKSPACE, tree],
    queryFn: () => api.categories.list({ workspace: WORKSPACE, tree })
  });
