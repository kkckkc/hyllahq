import type { CategoryCriteria, CategoryRule } from '@hyllahq/api-types/categoriesContract';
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

/**
 * What a category and the categories below it hold, as far as the user may see. Kept with the
 * record searches like the counts of the tree, which are shown next to it.
 */
export const categoryStatsQuery = (workspace: string, id: string) =>
  queryOptions({
    queryKey: ['entities', 'search', workspace, 'categoryStats', id],
    queryFn: () => api.categories.stats({ workspace, id }),
    staleTime: 0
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

/** A page of the records in a category and why they are there, or of those excluded from it. */
export const categoryMembersQuery = (
  workspace: string,
  id: string,
  state: 'included' | 'excluded',
  page: number
) =>
  queryOptions({
    queryKey: ['categories', workspace, 'members', id, state, page],
    queryFn: () =>
      api.categories.members({
        workspace,
        id,
        state,
        limit: CATEGORY_PAGE_SIZE,
        offset: (page - 1) * CATEGORY_PAGE_SIZE
      }),
    // Keeps the rows on screen while the next page loads
    placeholderData: keepPreviousData
  });

export const categorySearchQuery = (workspace: string, tree: string, query: string, limit = 25) =>
  queryOptions({
    queryKey: ['categories', workspace, tree, 'search', query, limit],
    queryFn: () => api.categories.search({ workspace, tree, query, limit })
  });

/**
 * How many records are in each category of a tree, and in none. Kept with the record searches, as
 * whatever changes the records of a list changes these too.
 */
export const categoryCountsQuery = (workspace: string, tree: string) =>
  queryOptions({
    queryKey: ['entities', 'search', workspace, 'categoryCounts', tree],
    queryFn: () => api.categories.counts({ workspace, tree }),
    staleTime: 0
  });

export const categoryMappingsQuery = (workspace: string) =>
  queryOptions({
    queryKey: ['categoryMappings', workspace],
    queryFn: () => api.categoryMappings.list({ workspace })
  });

/** Where each channel places a category. Kept with the record searches, as it counts records. */
export const channelMappingsQuery = (workspace: string, id: string) =>
  queryOptions({
    queryKey: ['entities', 'search', workspace, 'channelMappings', id],
    queryFn: () => api.categoryMappings.byChannel({ workspace, id }),
    staleTime: 0
  });

/** Records in or kept out of a smart category whatever its rule says. */
export type RuleExceptions = { pinned_ids: string[]; excluded_ids: string[] };

/**
 * How many records the rule matches now, some of them, how many each condition matches alone, and
 * what the exceptions change.
 */
export const rulePreviewQuery = (
  workspace: string,
  rule: CategoryRule,
  conditions: CategoryCriteria[],
  exceptions: RuleExceptions = { pinned_ids: [], excluded_ids: [] }
) =>
  queryOptions({
    queryKey: ['categories', 'rulePreview', workspace, rule, conditions, exceptions],
    queryFn: () => api.categories.previewRule({ workspace, rule, conditions, ...exceptions }),
    enabled: rule.entity_type_id !== ''
  });

export const incomingMappingsQuery = (workspace: string, id: string) =>
  queryOptions({
    queryKey: ['categoryMappings', workspace, 'incoming', id],
    queryFn: () => api.categoryMappings.incoming({ workspace, id })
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
