import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/apiClient';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { rulesKey } from './ruleQueries';

/** Pauses, resumes and runs a rule as it is saved, and removes what a paused one wrote. */
export const useRuleStatus = () => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  const onSuccess = () => queryClient.invalidateQueries({ queryKey: rulesKey(workspace) });
  const setStatus = useMutation({
    mutationFn: (input: { id: string; status: 'active' | 'paused' }) =>
      api.rules.setStatus({ workspace, ...input }),
    onSuccess
  });
  const removeValues = useMutation({
    mutationFn: (id: string) => api.rules.removeValues({ workspace, id }),
    onSuccess
  });
  const run = useMutation({
    mutationFn: (id: string) => api.rules.run({ workspace, id }),
    // Also when it is refused, as it is when someone else has started it
    onSettled: onSuccess
  });
  return { setStatus, removeValues, run };
};
