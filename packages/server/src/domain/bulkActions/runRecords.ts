import type { Access } from '@hyllahq/api-types/permissions';
import type { DatabaseAdapter } from '../../db/database';
import { readTitles } from '../variants/variantTree';
import { valueReachesOf } from '../workspace/recordAccess';

/** What to call each record: a title the user may read, or else its id. */
export const recordNames = async (
  db: DatabaseAdapter,
  access: Access,
  workspace: string,
  ids: readonly string[]
): Promise<(id: string) => string> => {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return id => id;
  const reaches = await valueReachesOf(db, access, workspace, unique);
  const titles = await readTitles(db, workspace, unique, reaches);
  return id => titles.get(id) ?? id;
};
