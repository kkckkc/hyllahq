import type {
  Catalog,
  CatalogCriterion,
  CatalogExceptionInput
} from '@hyllahq/api-types/catalogsContract';
import { queryOptions } from '@tanstack/react-query';
import { api } from '../lib/apiClient';

export const catalogsQuery = (workspace: string) =>
  queryOptions({
    queryKey: ['catalogs', workspace],
    queryFn: () => api.catalogs.list({ workspace })
  });

/** How many records are in the workspace and in each catalog. */
export const catalogSizesQuery = (workspace: string) =>
  queryOptions({
    queryKey: ['catalogs', workspace, 'sizes'],
    queryFn: () => api.catalogs.sizes({ workspace })
  });

/** What a catalog holds, what differs in it and how complete it is. */
export const catalogOverviewQuery = (workspace: string, code: string) =>
  queryOptions({
    queryKey: ['catalogs', workspace, 'overview', code],
    queryFn: () => api.catalogs.overview({ workspace, catalog: code })
  });

/** The conditions of a catalog that cannot be used. */
export const catalogProblemsQuery = ({ workspace, code, criteria }: Catalog) =>
  queryOptions({
    queryKey: ['catalogs', workspace, 'problems', code],
    queryFn: () => api.catalogs.problems({ workspace, catalog: code }),
    enabled: criteria !== null
  });

/** The products a catalog has whatever its conditions say, or never; as many as can be edited. */
export const catalogExceptionsQuery = (workspace: string, code: string) =>
  queryOptions({
    queryKey: ['catalogs', workspace, 'exceptions', code],
    queryFn: () => api.catalogs.exceptions({ workspace, catalog: code, limit: 100 })
  });

/** What conditions match now, and what saving them would move. */
export const catalogPreviewQuery = (
  workspace: string,
  /** Undefined for a catalog that is not made yet */
  catalog: string | undefined,
  criteria: CatalogCriterion[],
  exceptions: CatalogExceptionInput[]
) =>
  queryOptions({
    queryKey: ['catalogs', workspace, 'preview', catalog ?? null, criteria, exceptions],
    queryFn: () =>
      api.catalogs.previewRule({
        workspace,
        ...(catalog === undefined ? {} : { catalog }),
        criteria,
        exceptions
      }),
    enabled: criteria.length > 0
  });
