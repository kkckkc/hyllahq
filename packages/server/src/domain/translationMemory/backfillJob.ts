import { z } from 'zod';
import type { DatabaseAdapter } from '../../db/database';
import type { JobDefinition } from '../jobs/jobDefinition';
import type { SystemSchedule } from '../jobs/scheduling';
import { entityChain } from '../values/valueService';
import type { TranslatedValueKey } from './db/translationMemoryDatabase';
import { rememberTranslation } from './remember';

export const MEMORY_BACKFILL_JOB_TYPE = 'translations.backfill-memory';

/** How many values are added in one transaction. */
const CHUNK = 200;

export const memoryBackfillSchedule: SystemSchedule = {
  name: 'backfill-translation-memory',
  jobType: MEMORY_BACKFILL_JOB_TYPE,
  recurrence: { type: 'interval', minutes: 60 },
  runOnCreate: true
};

/**
 * Adds the translations made before there was a translation memory. A run that is stopped starts
 * over: what is already there is left as it is.
 */
export const createMemoryBackfillJob = (
  db: DatabaseAdapter
): JobDefinition<Record<string, unknown>> => ({
  type: MEMORY_BACKFILL_JOB_TYPE,
  payloadSchema: z.record(z.string(), z.unknown()),
  handler: async run => {
    let values = 0;
    for (const workspace of await db.translationMemory.pendingBackfills()) {
      const attributes = new Map(
        (await db.attributes.listAttributes(workspace, true)).map(a => [a.id, a])
      );
      let after: TranslatedValueKey | null = null;
      for (;;) {
        run.signal.throwIfAborted();
        const keys: TranslatedValueKey[] = await db.translationMemory.listTranslatedValues(
          workspace,
          after,
          CHUNK
        );
        if (keys.length === 0) break;
        await db.core.transaction(async tx => {
          for (const key of keys) {
            const attribute = attributes.get(key.attribute_id);
            const candidate = await tx.values.getCandidate({ workspace_id: workspace, ...key });
            if (attribute === undefined || candidate === null) continue;
            const chain = await entityChain(tx, workspace, key.entity_id);
            await rememberTranslation(tx, chain, attribute, candidate, { ifNew: true });
          }
        });
        values += keys.length;
        after = keys.at(-1)!;
      }
      await db.translationMemory.completeBackfill(workspace);
    }
    return { values };
  }
});
