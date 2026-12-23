import { keepPreviousData, queryOptions } from '@tanstack/react-query';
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

/** The roots of a large tree, or the direct children of a category. */
export const categoryChildrenQuery = (workspace: string, tree: string, parentId: string | null) =>
  queryOptions({
    queryKey: ['categories', workspace, tree, 'children', parentId],
    queryFn: () => api.categories.children({ workspace, tree, parent_id: parentId ?? undefined })
  });

export const categoryQuery = (workspace: string, id: string) =>
  queryOptions({
    queryKey: ['categories', workspace, 'one', id],
    queryFn: () => api.categories.get({ workspace, id })
  });

/** What a category and the categories below it hold, as far as the user may see. */
export const categoryStatsQuery = (workspace: string, id: string) =>
  queryOptions({
    queryKey: ['categories', workspace, 'stats', id],
    queryFn: () => api.categories.stats({ workspace, id })
  });

export const CATEGORY_PAGE_SIZE = 25;

/** One page, from 1, of the records placed in the category itself. */
export const categoryEntitiesQuery = (workspace: string, id: string, page: number) =>
  queryOptions({
    queryKey: ['categories', workspace, 'entities', id, page],
    queryFn: () =>
      api.categories.entities({
        workspace,
        id,
        limit: CATEGORY_PAGE_SIZE,
        offset: (page - 1) * CATEGORY_PAGE_SIZE
      }),
    placeholderData: keepPreviousData
  });

export const categorySearchQuery = (workspace: string, tree: string, query: string, limit = 25) =>
  queryOptions({
    queryKey: ['categories', workspace, tree, 'search', query, limit],
    queryFn: () => api.categories.search({ workspace, tree, query, limit })
  });

export const categoryMappingsQuery = (workspace: string) =>
  queryOptions({
    queryKey: ['categoryMappings', workspace],
    queryFn: () => api.categoryMappings.list({ workspace })
  });

export const taxonomyUpdatesQuery = (workspace: string, tree: string) =>
  queryOptions({
    queryKey: ['taxonomyUpdates', workspace, tree],
    queryFn: () => api.taxonomyUpdates.list({ workspace, tree })
  });

export const taxonomyUpdateQuery = (workspace: string, id: string) =>
  queryOptions({
    queryKey: ['taxonomyUpdates', workspace, 'one', id],
    queryFn: () => api.taxonomyUpdates.get({ workspace, id })
  });
