import type { CatalogCriterion } from '@hyllahq/api-types/catalogsContract';
import type { Channel } from '@hyllahq/api-types/channelsContract';
import { queryOptions } from '@tanstack/react-query';
import { api } from '../lib/apiClient';

export const channelsQuery = (workspace: string) =>
  queryOptions({
    queryKey: ['channels', workspace],
    queryFn: () => api.channels.list({ workspace })
  });

/** The conditions of a channel that cannot be used. */
export const channelProblemsQuery = ({ code, criteria }: Channel, workspace: string) =>
  queryOptions({
    queryKey: ['channels', workspace, 'problems', code],
    queryFn: () => api.channels.problems({ workspace, channel: code }),
    enabled: criteria !== null
  });

/** How many records of a catalog, or of the workspace, conditions match now. */
export const channelCriteriaPreviewQuery = (
  workspace: string,
  catalog: string | null,
  criteria: CatalogCriterion[]
) =>
  queryOptions({
    queryKey: ['channels', workspace, 'criteriaPreview', catalog, criteria],
    queryFn: () => api.channels.previewCriteria({ workspace, catalog_code: catalog, criteria }),
    enabled: criteria.length > 0
  });
