import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';

/** Runs a change to categories, refreshes what shows them and closes the dialog when it is done. */
export const useSave = (mutationFn: () => Promise<unknown>, onClose: () => void) => {
  const queryClient = useQueryClient();
  const [error, setError] = useState<unknown>(null);
  const save = useMutation({
    mutationFn,
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['categoryTrees'] });
      await queryClient.invalidateQueries({ queryKey: ['categories'] });
      // Moving a category moves its records in the counts of those above it
      await queryClient.invalidateQueries({ queryKey: ['entities', 'search'] });
      onClose();
    },
    onError: setError
  });
  return { save, error };
};
