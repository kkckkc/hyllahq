import { isSearchable } from '@hyllahq/api-types/entitiesContract';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { api } from '../lib/apiClient';

const SEARCH_DELAY_MS = 200;

/** The records matching the text, asked for once typing pauses. */
export const useQuickSearch = (workspace: string, text: string, enabled: boolean) => {
  const [settled, setSettled] = useState(text);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(text), SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [text]);

  const wanted = enabled && isSearchable(text);
  const query = useQuery({
    queryKey: ['entities', 'search', workspace, 'quick', settled],
    queryFn: () => api.entities.quickSearch({ workspace, q: settled }),
    enabled: wanted && isSearchable(settled),
    placeholderData: keepPreviousData,
    retry: false
  });
  return {
    items: wanted ? (query.data?.items ?? []) : [],
    more: wanted && query.data?.more === true,
    searching: wanted && (settled !== text || query.isFetching),
    failed: wanted && query.isError
  };
};
