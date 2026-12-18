import type { PassportSettings } from '@hyllahq/api-types/passportContract';
import { queryOptions, useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/apiClient';

export const passportQuery = (workspace: string, channel: string) =>
  queryOptions({
    queryKey: ['passport', workspace, channel],
    queryFn: () => api.passport.get({ workspace, channel })
  });

export const useSavePassport = (workspace: string, channel: string) => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (settings: Omit<PassportSettings, 'channel'>) =>
      api.passport.put({ workspace, channel, ...settings }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['passport', workspace] })
  });
};
