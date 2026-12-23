import type { RecurringDefinition } from '@hyllahq/api-types/recurringContract';
import { queryOptions, useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/apiClient';
import { useWorkspaceId } from '../workspaces/currentWorkspace';

export const recurringKey = (workspace: string) => ['recurring', workspace];

export const recurringQuery = (
  workspace: string,
  filter: { channel?: string; publication_id?: string }
) =>
  queryOptions({
    queryKey: [...recurringKey(workspace), 'list', filter],
    queryFn: () => api.recurring.list({ workspace, ...filter }),
    // Runs start and finish while it is open
    refetchInterval: 5000
  });

export type RecurringSettings = Pick<
  RecurringDefinition,
  'subject' | 'recurrence' | 'run_unchanged'
>;

export const useSaveRecurring = (id: string | undefined, onSaved: () => void) => {
  const workspace = useWorkspaceId();
  const client = useQueryClient();
  return useMutation({
    mutationFn: (settings: RecurringSettings) =>
      id === undefined
        ? api.recurring.create({ workspace, ...settings })
        : api.recurring.update({ workspace, id, ...settings }),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: recurringKey(workspace) });
      onSaved();
    }
  });
};

export const useRecurringAction = (id: string) => {
  const workspace = useWorkspaceId();
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (action: 'pause' | 'resume' | 'run' | 'delete') => {
      await api.recurring[action]({ workspace, id });
    },
    onSuccess: () => client.invalidateQueries({ queryKey: recurringKey(workspace) })
  });
};
