import { z } from 'zod';

/** Where a column of a delivery takes its value from. */
export const columnSourceSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('field'),
    field: z.string().trim().min(1).max(100).describe('The name in the shaped export values')
  }),
  z.object({ type: z.literal('entity_id') }),
  z.object({ type: z.literal('level') }),
  z.object({ type: z.literal('category_id') }),
  z.object({ type: z.literal('category_path') }),
  z.object({ type: z.literal('text'), value: z.string().max(500) })
]);
export type ColumnSource = z.infer<typeof columnSourceSchema>;
