import { queryOptions, useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/apiClient';

/**
 * Whether the record is ready for each channel. Keyed under the values so that saving refreshes
 * it, and never fresh for long, as edits to the variants below change it too.
 */
export const readinessQuery = (workspace: string, entityId: string) =>
  queryOptions({
    queryKey: ['values', workspace, 'readiness', entityId],
    queryFn: () => api.readiness.get({ workspace, id: entityId }),
    staleTime: 0
  });

/** The targets that go by criteria, and whether the product matches them. */
export const targetMatchesQuery = (workspace: string, entityId: string) =>
  queryOptions({
    queryKey: ['values', workspace, 'readiness', entityId, 'targets'],
    queryFn: () => api.readiness.targets({ workspace, id: entityId }),
    staleTime: 0
  });

/** What the channel is sent of one record in a locale. */
export const readinessPreviewQuery = (
  workspace: string,
  entityId: string,
  channel: string,
  locale: string,
  variant: string
) =>
  queryOptions({
    queryKey: ['values', workspace, 'readinessPreview', entityId, channel, locale, variant],
    queryFn: () => api.readiness.preview({ workspace, id: entityId, channel, locale, variant }),
    staleTime: 0
  });

export const useDismissRejection = (workspace: string) => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ entityId, rejectionId }: { entityId: string; rejectionId: string }) =>
      api.readiness.dismiss({ workspace, id: entityId, rejection: rejectionId }),
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: ['values', workspace, 'readiness'] }),
        queryClient.invalidateQueries({ queryKey: ['channelIssues', workspace] }),
        queryClient.invalidateQueries({ queryKey: ['home', workspace] })
      ])
  });
};

/** How the record stands at the data pools it has been sent to. */
export const gdsnStatusQuery = (workspace: string, entityId: string) =>
  queryOptions({
    queryKey: ['values', workspace, 'readiness', entityId, 'gdsn'],
    queryFn: () => api.deliveries.gdsnStatus({ workspace, id: entityId }),
    staleTime: 0
  });

/** How the record stands in Google Merchant Center. */
export const merchantStatusQuery = (workspace: string, entityId: string) =>
  queryOptions({
    queryKey: ['values', workspace, 'readiness', entityId, 'merchant'],
    queryFn: () => api.deliveries.merchantStatus({ workspace, id: entityId }),
    staleTime: 0
  });

/** How the record is listed on Amazon. */
export const amazonStatusQuery = (workspace: string, entityId: string) =>
  queryOptions({
    queryKey: ['values', workspace, 'readiness', entityId, 'amazon'],
    queryFn: () => api.deliveries.amazonStatus({ workspace, id: entityId }),
    staleTime: 0
  });
