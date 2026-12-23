import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/apiClient';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { categoriesQuery } from './categoryQueries';
import { applyMove, type MoveTarget } from './categoryTreeDraft';

/** Moves a category to a place in its tree, shown at once and saved in the order it was done. */
export const useMoveCategory = (treeCode: string) => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  const { queryKey } = categoriesQuery(workspace, treeCode);
  const mutationKey = ['moveCategory', workspace, treeCode];

  const move = useMutation({
    mutationKey,
    // One at a time, as each place is counted after the moves before it
    scope: { id: mutationKey.join(':') },
    mutationFn: ({ id, target }: { id: string; target: MoveTarget }) =>
      api.categories.move({ workspace, id, ...target }),
    onMutate: async ({ id, target }) => {
      await queryClient.cancelQueries({ queryKey, exact: true });
      const before = queryClient.getQueryData(queryKey);
      queryClient.setQueryData(queryKey, before && applyMove(before, id, target));
      const parent = before?.find(category => category.id === id)?.parent_id;
      return { reparented: parent !== target.parent_id };
    },
    onSettled: async (_data, _error, _move, context) => {
      // Moving a category moves its records in the counts of those above it
      if (context?.reparented) {
        void queryClient.invalidateQueries({ queryKey: ['entities', 'search'] });
      }
      // Not while others wait, whose places the server does not know yet
      if (queryClient.isMutating({ mutationKey }) === 1) {
        await queryClient.invalidateQueries({ queryKey: ['categories'] });
      }
    }
  });

  return {
    move,
    /** The tree with every move so far, also those that are not on the screen yet */
    latest: () => queryClient.getQueryData(queryKey) ?? []
  };
};
