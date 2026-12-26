import type { EntitySearchFilterInput } from '@hyllahq/api-types/entitiesContract';
import { isSearchable } from '@hyllahq/api-types/recordBasics';
import type { RecordFilter } from '@hyllahq/api-types/recordFilter';
import type { SavedView, SavedViewVisibility } from '@hyllahq/api-types/savedViewsContract';
import { queryOptions, useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../../lib/apiClient';

/** The user's own views of a record type, and those shared with the workspace. */
export const savedViewsQuery = (workspace: string, entityTypeId: string) =>
  queryOptions({
    queryKey: ['saved-views', workspace, entityTypeId],
    queryFn: () => api.savedViews.list({ workspace, entity_type_id: entityTypeId })
  });

export const savedViewQuery = (workspace: string, id: string) =>
  queryOptions({
    queryKey: ['saved-views', workspace, 'one', id],
    queryFn: () => api.savedViews.get({ workspace, id }),
    retry: false
  });

/** A view from before searches had a minimum length may hold a shorter one, which is ignored. */
const searchable = ({ match, conditions }: RecordFilter): RecordFilter => ({
  match,
  conditions: conditions.filter(one => one.field !== 'text' || isSearchable(one.text))
});

/** How many records a view matches for the user. */
export const viewCountQuery = (workspace: string, view: SavedView) =>
  queryOptions({
    queryKey: [
      'entities',
      'search',
      workspace,
      'view-count',
      view.entity_type_id,
      view.record_filter
    ],
    queryFn: () =>
      api.entities.search({
        workspace,
        entity_type_id: view.entity_type_id,
        record_filter: JSON.stringify(searchable(view.record_filter)),
        limit: 1
      }),
    select: page => page.total,
    retry: false
  });

export type ViewFields = {
  name: string;
  visibility: SavedViewVisibility;
  query: EntitySearchFilterInput;
  columns: string[] | null;
};

export const useSavedViewMutations = (workspace: string, entityTypeId: string) => {
  const queryClient = useQueryClient();
  const onSettled = () => queryClient.invalidateQueries({ queryKey: ['saved-views', workspace] });
  return {
    create: useMutation({
      mutationFn: (fields: ViewFields) =>
        api.savedViews.create({ workspace, entity_type_id: entityTypeId, ...fields }),
      onSettled
    }),
    update: useMutation({
      mutationFn: ({ id, ...fields }: Partial<ViewFields> & { id: string }) =>
        api.savedViews.update({ workspace, id, ...fields }),
      onSettled
    }),
    remove: useMutation({
      mutationFn: (id: string) => api.savedViews.delete({ workspace, id }),
      onSettled
    }),
    watch: useMutation({
      mutationFn: ({ id, watching }: { id: string; watching: boolean }) =>
        watching
          ? api.savedViews.watch({ workspace, id })
          : api.savedViews.unwatch({ workspace, id }),
      onSettled
    })
  };
};
