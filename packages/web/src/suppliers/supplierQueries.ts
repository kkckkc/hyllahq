import { queryOptions } from '@tanstack/react-query';
import { api } from '../lib/apiClient';

export const suppliersQuery = (workspace: string) =>
  queryOptions({
    queryKey: ['suppliers', workspace],
    queryFn: () => api.suppliers.list({ workspace })
  });

export const supplierUsersQuery = (workspace: string, supplierId: string) =>
  queryOptions({
    queryKey: ['suppliers', workspace, supplierId, 'users'],
    queryFn: () => api.suppliers.users({ workspace, supplier_id: supplierId }),
    // Until the job server has sent what is waiting
    refetchInterval: false
  });

export const supplierProductsQuery = (workspace: string, supplierId: string) =>
  queryOptions({
    queryKey: ['suppliers', workspace, supplierId, 'products'],
    queryFn: () => api.suppliers.products({ workspace, supplier_id: supplierId })
  });

export const supplierRequestsQuery = (workspace: string, supplierId: string) =>
  queryOptions({
    queryKey: ['suppliers', workspace, supplierId, 'requests'],
    queryFn: () => api.suppliers.requests.list({ workspace, supplier_id: supplierId })
  });
