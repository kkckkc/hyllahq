import type { SignalAlertRuleInput } from '@hyllahq/api-types/signalAlertsContract';
import { queryOptions, useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/apiClient';

export const signalAlertsQuery = (workspace: string, channel: string) =>
  queryOptions({
    queryKey: ['signal-alerts', workspace, channel],
    queryFn: () => api.signalAlerts.list({ workspace, channel })
  });

export const signalAlertRecipientsQuery = (workspace: string, channel: string) =>
  queryOptions({
    queryKey: ['signal-alerts', workspace, channel, 'recipients'],
    queryFn: () => api.signalAlerts.recipients({ workspace, channel })
  });

export const useSignalAlertMutations = (workspace: string, channel: string) => {
  const queryClient = useQueryClient();
  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: ['signal-alerts', workspace, channel] });
  return {
    create: useMutation({
      mutationFn: (rule: SignalAlertRuleInput) =>
        api.signalAlerts.create({ workspace, channel, rule }),
      onSuccess: refresh
    }),
    update: useMutation({
      mutationFn: ({ id, rule }: { id: string; rule: SignalAlertRuleInput }) =>
        api.signalAlerts.update({ workspace, channel, id, rule }),
      onSuccess: refresh
    }),
    remove: useMutation({
      mutationFn: (id: string) => api.signalAlerts.delete({ workspace, channel, id }),
      onSuccess: refresh
    })
  };
};
