import type { CurrentUser } from '@hyllahq/api-types/authContract';
import { ORPCError } from '@orpc/client';
import { queryOptions } from '@tanstack/react-query';
import { api } from '../lib/apiClient';

/** The signed in user, or null when signed out. */
export const currentUserQuery = queryOptions({
  queryKey: ['currentUser'],
  queryFn: async (): Promise<CurrentUser | null> => {
    try {
      return await api.session.me();
    } catch (error) {
      if (error instanceof ORPCError && error.status === 401) return null;
      throw error;
    }
  }
});

export const authConfigQuery = queryOptions({
  queryKey: ['authConfig'],
  queryFn: () => api.auth.config(),
  staleTime: Number.POSITIVE_INFINITY
});
