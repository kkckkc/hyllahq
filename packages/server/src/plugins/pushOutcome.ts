import { z } from 'zod';
import type { ConnectorRecord, PushOutcome } from './connectors';

/** The JSON a push connector of a sandboxed bundle returns. */
export const pushOutcomeSchema: z.ZodType<PushOutcome> = z.object({
  results: z.array(
    z.object({
      id: z.string(),
      status: z.enum(['ok', 'error']),
      message: z.string().max(1000).optional()
    })
  )
}) as z.ZodType<PushOutcome>;

/** The problem with an outcome that does not answer for each record sent exactly once, if any. */
export const outcomeProblem = (records: readonly ConnectorRecord[], outcome: PushOutcome) => {
  const sent = new Set(records.map(record => record.id));
  const seen = new Set<string>();
  for (const { id } of outcome.results) {
    if (!sent.has(id)) return `a result for '${id}', which was not sent`;
    if (seen.has(id)) return `more than one result for '${id}'`;
    seen.add(id);
  }
  const missing = records.find(record => !seen.has(record.id));
  return missing ? `no result for '${missing.id}'` : null;
};
