import type { Access } from '@hyllahq/api-types/permissions';
import type { DatabaseAdapter } from '../../db/database';
import { readTitles } from '../variants/variantTree';
import { valueReachesOf } from '../workspace/recordAccess';

/** The title of each record, or of its nearest ancestor with one, as variants often have none. */
export const inheritedTitles = async (
  db: DatabaseAdapter,
  access: Access,
  workspace: string,
  ids: string[]
) => {
  const result = new Map<string, string>();
  // Which record each one still without a title is looking at
  let looking = new Map(ids.map(id => [id, id]));
  while (looking.size > 0) {
    const at = [...new Set(looking.values())];
    const titles = await readTitles(
      db,
      workspace,
      at,
      await valueReachesOf(db, access, workspace, at)
    );
    const next = new Map<string, string>();
    for (const [id, current] of looking) {
      const title = titles.get(current);
      if (title !== null && title !== undefined) result.set(id, title);
      else {
        const parent = (await db.entities.getEntity(workspace, current))?.parent_id;
        if (parent) next.set(id, parent);
      }
    }
    looking = next;
  }
  return result;
};
