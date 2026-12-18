import { queryOptions } from '@tanstack/react-query';
import { SIGNAL_SUMMARY_DEFAULT_DAYS } from '@hyllahq/api-types/signalsContract';
import { api } from '../lib/apiClient';

/** How the record, and the variants below it, do in channels. */
export const signalSummaryQuery = (
  workspace: string,
  entityId: string,
  days = SIGNAL_SUMMARY_DEFAULT_DAYS
) =>
  queryOptions({
    queryKey: ['signals', workspace, 'summary', entityId, days],
    queryFn: () => api.signals.summary({ workspace, id: entityId, days })
  });
