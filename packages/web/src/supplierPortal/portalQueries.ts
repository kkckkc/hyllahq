import { queryOptions } from '@tanstack/react-query';
import { api } from '../lib/apiClient';

export const portalRequestsQuery = queryOptions({
  queryKey: ['supplierPortal', 'requests'],
  queryFn: () => api.supplierPortal.requests()
});

export const portalRequestQuery = (requestId: string) =>
  queryOptions({
    queryKey: ['supplierPortal', 'request', requestId],
    queryFn: () => api.supplierPortal.request({ request_id: requestId })
  });
