import type { DatabaseAdapter } from '../../db/database';
import type { RuleDb } from './db/rulesDatabase';

/** The families there are, or none when no rule asks about them: this is read on every write. */
export const familiesAskedFor = async (
  db: DatabaseAdapter,
  workspaceId: string,
  rules: readonly Pick<RuleDb, 'definition'>[]
): Promise<ReadonlySet<string>> => {
  const asked = rules.some(({ definition }) =>
    [definition.record_filter, definition.check?.requirement].some(filter =>
      filter?.conditions.some(({ field }) => field === 'family')
    )
  );
  return new Set(asked ? (await db.entities.listFamilies(workspaceId)).map(({ id }) => id) : []);
};
