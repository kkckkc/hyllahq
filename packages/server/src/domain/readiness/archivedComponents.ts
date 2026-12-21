import type { Access } from '@hyllahq/api-types/permissions';
import type { DatabaseAdapter } from '../../db/database';
import { entityChain } from '../values/valueService';
import { readTitles } from '../variants/variantTree';
import { valueReachesOf, visibleTo } from '../workspace/recordAccess';

export type ArchivedComponent = { id: string; title: string | null };

/**
 * Finds the archived records a bundle or kit holds, for a record that is sent to a channel. The
 * relation types that hold components are the acyclic ones, with the bundle at the source end. A
 * record holds what its ancestors hold, and a record is archived with the ones above it. The title
 * is null when the record has none or the caller cannot read it. Answers are kept per record.
 */
export const archivedComponentFinder = (db: DatabaseAdapter, workspace: string, access: Access) => {
  let types: Promise<Set<string>> | undefined;
  const holdingTypes = () => {
    types ??= db.relations
      .listTypes(workspace)
      .then(list => new Set(list.filter(type => type.acyclic).map(type => type.code)));
    return types;
  };

  const archived = new Map<string, Promise<boolean>>();
  const isArchived = (id: string): Promise<boolean> => {
    const known = archived.get(id);
    if (known !== undefined) return known;
    const result = db.entities.getEntity(workspace, id).then(async entity => {
      if (!entity) return false;
      if (entity.status === 'archived') return true;
      return entity.parent_id !== null && (await isArchived(entity.parent_id));
    });
    archived.set(id, result);
    return result;
  };

  const found = new Map<string, Promise<ArchivedComponent[]>>();
  const find = async (entityId: string): Promise<ArchivedComponent[]> => {
    const holding = await holdingTypes();
    if (holding.size === 0) return [];
    const components = new Set<string>();
    for (const holder of await entityChain(db, workspace, entityId)) {
      for (const relation of await db.relations.listForEntity(workspace, holder)) {
        if (relation.source_entity_id === holder && holding.has(relation.type_code)) {
          components.add(relation.target_entity_id);
        }
      }
    }
    const gone: string[] = [];
    for (const id of components) if (await isArchived(id)) gone.push(id);
    if (gone.length === 0) return [];
    const readable = await visibleTo(db, access, await db.entities.getEntities(workspace, gone));
    const readableIds = readable.map(entity => entity.id);
    const titles = await readTitles(
      db,
      workspace,
      readableIds,
      await valueReachesOf(db, access, workspace, readableIds)
    );
    return gone.toSorted().map(id => ({ id, title: titles.get(id) ?? null }));
  };

  return (entityId: string) => {
    const known = found.get(entityId);
    if (known !== undefined) return known;
    const result = find(entityId);
    found.set(entityId, result);
    return result;
  };
};
