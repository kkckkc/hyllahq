import { reorderAmong } from '@hyllahq/api-types/attributeOrder';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/apiClient';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { attributesQuery } from './attributeQueries';

/** Puts the attributes of a group in an order, shown at once and saved in the order it was done. */
export const useReorderAttributes = () => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  const { queryKey } = attributesQuery(workspace);
  const mutationKey = ['reorderAttributes', workspace];

  return useMutation({
    mutationKey,
    scope: { id: mutationKey.join(':') },
    mutationFn: ({ groupId, ids }: { groupId: string; ids: string[] }) =>
      api.attributeGroups.reorderAttributes({ workspace, id: groupId, attribute_ids: ids }),
    onMutate: async ({ ids }) => {
      await queryClient.cancelQueries({ queryKey, exact: true });
      queryClient.setQueryData(queryKey, before => before && reorderAmong(before, ids));
    },
    onSettled: async () => {
      // Not while others wait, whose order the server does not know yet
      if (queryClient.isMutating({ mutationKey }) === 1) {
        await queryClient.invalidateQueries({ queryKey: ['attributes'] });
      }
    }
  });
};
