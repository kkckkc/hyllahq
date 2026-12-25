import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';

/** Runs a change to categories, refreshes what shows them and then passes on the result. */
export const useSave = <T>(mutationFn: () => Promise<T>, onDone: (result: T) => void) => {
  const queryClient = useQueryClient();
  const [error, setError] = useState<unknown>(null);
  const save = useMutation({
    mutationFn,
    onSuccess: async result => {
      await queryClient.invalidateQueries({ queryKey: ['categoryTrees'] });
      await queryClient.invalidateQueries({ queryKey: ['categories'] });
      // Moving a category moves its records in the counts of those above it, and creating one can
      // pin and exclude records, which show their categories and history
      await queryClient.invalidateQueries({ queryKey: ['entities'] });
      onDone(result);
    },
    onError: setError
  });
  return { save, error };
};
