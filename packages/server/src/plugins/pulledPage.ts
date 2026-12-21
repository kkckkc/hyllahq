import { z } from 'zod';
import type { PulledPage } from './connectors';

/** The JSON a pull connector returns, from a plugin or from a sandboxed bundle. */
export const pulledPageSchema: z.ZodType<PulledPage> = z.object({
  records: z.array(
    z.object({
      match: z.union([
        z.object({ id: z.string() }),
        z.object({ identifier: z.object({ system: z.string(), id: z.string() }) })
      ]),
      values: z.array(
        z.object({
          attribute: z.string(),
          locale: z.string().optional(),
          catalog: z.string().optional(),
          channel: z.string().optional(),
          value: z.unknown()
        })
      )
    })
  ),
  cursor: z.unknown(),
  done: z.boolean()
}) as z.ZodType<PulledPage>;
