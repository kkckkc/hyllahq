import type { CommentThread } from '@hyllahq/api-types/commentsContract';
import type { DatabaseAdapter } from '../../db/database';
import type { ModelLabeller } from '../locales/modelLabels';
import { entityChain, type ReadValue } from '../values/valueService';

type Sits = NonNullable<NonNullable<CommentThread['current_value']>['sits']>;

/**
 * Where the record holding a value sits in its variant tree, and how many variants take the value
 * from it. Null when the record is not part of a variant tree.
 *
 * The levels below the model are named by their axes. Reach counts the variants at the deepest
 * level below the holder, not those under a record that sets its own value for the same address.
 */
export const whereItSits = async (
  db: DatabaseAdapter,
  workspaceId: string,
  current: ReadValue,
  attributeId: string,
  nameOf: ModelLabeller
): Promise<Sits | null> => {
  const holderId = current.from.entity_id;
  const chain = await entityChain(db, workspaceId, holderId);
  const root = await db.entities.getEntity(workspaceId, chain.at(-1)!);
  if (root?.variant_definition_id == null) return null;
  const definition = await db.variants.getDefinition(workspaceId, root.variant_definition_id);
  if (definition === null) return null;

  const attributes = new Map(
    (await db.attributes.listAttributes(workspaceId, true)).map(attribute => [
      attribute.id,
      nameOf(attribute)
    ])
  );
  const levels = definition.levels.map(
    level => level.axes.map(axis => attributes.get(axis) ?? axis).join(' · ') || '–'
  );

  const leafDepth = definition.levels.length;
  const holderDepth = chain.length - 1;
  let layer = [holderId];
  for (let depth = holderDepth; depth < leafDepth && layer.length > 0; depth++) {
    const children = (
      await Promise.all(layer.map(id => db.entities.listEntities(workspaceId, { parent_id: id })))
    ).flat();
    const own = await db.values.listCandidates(
      workspaceId,
      children.map(child => child.id)
    );
    // A record that sets its own value for the address cuts off everything below it
    const overridden = new Set(
      own
        .filter(
          candidate =>
            candidate.attribute_id === attributeId &&
            candidate.state === 'active' &&
            candidate.locale === current.from.locale &&
            candidate.catalog === current.from.catalog &&
            candidate.channel === current.from.channel
        )
        .map(candidate => candidate.entity_id)
    );
    layer = children.map(child => child.id).filter(id => !overridden.has(id));
  }
  const reach = holderDepth >= leafDepth ? 1 : layer.length;
  return { levels, level: chain.length - 1, reach };
};
