import { queryOptions } from '@tanstack/react-query';
import { WORKSPACE } from '../attributes/attributeQueries';
import { api } from '../lib/apiClient';

export const entityQuery = (entityId: string) =>
  queryOptions({
    queryKey: ['entities', 'detail', WORKSPACE, entityId],
    queryFn: () => api.entities.get({ workspace: WORKSPACE, id: entityId })
  });

/** Every value of the entity resolved for one locale and channel. */
export const entityValuesQuery = (entityId: string, locale: string, channel: string) =>
  queryOptions({
    queryKey: ['values', WORKSPACE, entityId, locale, channel],
    queryFn: () =>
      api.values.list({
        workspace: WORKSPACE,
        id: entityId,
        locale,
        channel,
        include_dormant: 'false'
      })
  });

/** The variant tree the record belongs to, with the axis values of each variant. */
export const entityTreeQuery = (entityId: string) =>
  queryOptions({
    queryKey: ['entities', 'tree', WORKSPACE, entityId],
    queryFn: () => api.entities.tree({ workspace: WORKSPACE, id: entityId })
  });

/** Missing required values and stored values that break a rule. Keyed under the values so saving refreshes it. */
export const validationQuery = (entityId: string) =>
  queryOptions({
    queryKey: ['values', WORKSPACE, entityId, 'validation'],
    queryFn: () => api.validation.check({ workspace: WORKSPACE, id: entityId })
  });
