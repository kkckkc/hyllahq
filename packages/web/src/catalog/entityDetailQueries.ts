import type { ContentScope } from './contentScope';
import { queryOptions } from '@tanstack/react-query';
import { api } from '../lib/apiClient';

export const entityQuery = (workspace: string, entityId: string) =>
  queryOptions({
    queryKey: ['entities', 'detail', workspace, entityId],
    queryFn: () => api.entities.get({ workspace, id: entityId })
  });

/** Every value of the entity as a channel or catalog shows it in one locale. */
export const entityValuesQuery = (
  workspace: string,
  entityId: string,
  locale: string,
  { catalog, channel }: ContentScope
) =>
  queryOptions({
    queryKey: ['values', workspace, entityId, locale, catalog, channel],
    queryFn: () =>
      api.values.list({
        workspace,
        id: entityId,
        locale,
        catalog,
        channel,
        include_dormant: 'false'
      })
  });

/** What is stored on the record itself, before resolution: where each attribute has a value. */
export const entityCandidatesQuery = (workspace: string, entityId: string) =>
  queryOptions({
    queryKey: ['values', workspace, entityId, 'candidates'],
    queryFn: () => api.values.candidates({ workspace, id: entityId })
  });

/** The variant tree the record belongs to, with the axis values of each variant. */
export const entityTreeQuery = (workspace: string, entityId: string) =>
  queryOptions({
    queryKey: ['entities', 'tree', workspace, entityId],
    queryFn: () => api.entities.tree({ workspace, id: entityId })
  });

/** Missing required values and stored values that break a rule. Keyed under the values so saving refreshes it. */
export const validationQuery = (workspace: string, entityId: string) =>
  queryOptions({
    queryKey: ['values', workspace, entityId, 'validation'],
    queryFn: () => api.validation.check({ workspace, id: entityId })
  });
