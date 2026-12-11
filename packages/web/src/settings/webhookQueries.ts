import { queryOptions } from '@tanstack/react-query';
import { api } from '../lib/apiClient';

export const webhooksQuery = (workspace: string) =>
  queryOptions({
    queryKey: ['webhooks', workspace],
    queryFn: () => api.webhooks.list({ workspace }),
    // Positions and failures move while the page is open
    refetchInterval: 10_000
  });

export const webhookDeliveriesQuery = (workspace: string, id: string) =>
  queryOptions({
    queryKey: ['webhooks', workspace, id, 'deliveries'],
    queryFn: () => api.webhooks.deliveries({ workspace, id, limit: 50 })
  });

/** The latest position of the workspace, to tell how far behind a webhook is. */
export const eventsHeadQuery = (workspace: string) =>
  queryOptions({
    queryKey: ['events', workspace, 'head'],
    queryFn: () => api.events.head({ workspace }),
    refetchInterval: 10_000
  });
