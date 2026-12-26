import { z } from 'zod';

export const entityStatuses = ['draft', 'active', 'archived'] as const;
export const entityStatusSchema = z.enum(entityStatuses);
export type EntityStatus = z.infer<typeof entityStatusSchema>;

/** The shortest free text search: the text index cannot answer anything shorter. */
export const MIN_SEARCH_LENGTH = 3;

/** Whether the text is long enough to search for. */
export const isSearchable = (q: string) => [...q].length >= MIN_SEARCH_LENGTH;

/** Whether something keeps a record, with its variants, from a channel in a locale. */
export const recordReadinessSchema = z.enum(['ready', 'not_ready']);
export type RecordReadiness = z.infer<typeof recordReadinessSchema>;

/** The most values of one attribute filter. */
export const MAX_FILTER_VALUES = 100;
