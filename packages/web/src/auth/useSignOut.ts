import { useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { api } from '../lib/apiClient';

export const useSignOut = () => {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  return async () => {
    await api.auth.logout();
    queryClient.clear();
    await navigate({ to: '/login' });
  };
};
