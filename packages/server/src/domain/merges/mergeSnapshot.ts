import { createHash } from 'node:crypto';
import { ORPCError } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import type { AssetKind } from '../assets/db/assetsDatabase';
import type { EntityDb } from '../entities/db/entitiesDatabase';
import { rolesOfType } from '../entities/typeAssetRoles';
import type { RelationDb } from '../relations/db/relationsDatabase';
import type { ValueCandidateDb } from '../values/db/valuesDatabase';
import { subtree } from '../values/valueService';
import { ownerLevel } from '../variants/db/variantsDatabase';
import { policiesByAttribute } from '../attributes/attributePolicy';
import { pairTrees } from './mergePlan';

const badRequest = (message: string) => new ORPCError('BAD_REQUEST', { message });

/** The root and everything below it, parents before children. */
const readTreeOf = async (db: DatabaseAdapter, workspace: string, root: EntityDb) => {
  const ids = await subtree(db, workspace, root.id);
  const byId = new Map(
    (await db.entities.getEntities(workspace, ids)).map(entity => [entity.id, entity])
  );
  return ids.map(id => byId.get(id)!);
};

/** The two records, checked to be ones that can be merged. */
const readRoots = async (
  db: DatabaseAdapter,
  workspace: string,
  mergedId: string,
  intoId: string
) => {
  if (mergedId === intoId) throw badRequest('A record cannot be merged into itself');
  const [merged, survivor] = await Promise.all(
    [mergedId, intoId].map(id => db.entities.getEntity(workspace, id))
  );
  if (!merged || !survivor) {
    throw new ORPCError('NOT_FOUND', { message: 'Entity not found' });
  }
  if (merged.parent_id !== null || survivor.parent_id !== null) {
    throw badRequest('Only records that are not variants can be merged');
  }
  if (merged.entity_type_id !== survivor.entity_type_id) {
    throw badRequest('Only records of the same entity type can be merged');
  }
  return { merged, survivor };
};

/** Whether the variant trees fit: one definition, or a record without variants joining the other. */
const checkTrees = (merged: EntityDb[], survivor: EntityDb[]) => {
  const [from, into] = [merged[0]!, survivor[0]!];
  const [a, b] = [from.variant_definition_id, into.variant_definition_id];
  if (a !== null && b !== null && a !== b) {
    throw badRequest('The records have different variant definitions');
  }
  if (merged.length > 1 && b === null) {
    throw badRequest(
      'The surviving record has no variant definition. Merge the other way round instead'
    );
  }
  if ((merged.length > 1 || survivor.length > 1) && from.family_id !== into.family_id) {
    throw badRequest('Records with variants can only be merged within one family');
  }
};

/** Everything a merge reads to decide what to do, in a stable order. */
export const readSnapshot = async (
  db: DatabaseAdapter,
  workspace: string,
  mergedId: string,
  intoId: string
) => {
  const roots = await readRoots(db, workspace, mergedId, intoId);
  const merged = await readTreeOf(db, workspace, roots.merged);
  const survivors = await readTreeOf(db, workspace, roots.survivor);
  checkTrees(merged, survivors);
  const tree = pairTrees(survivors, merged);
  const mergedIds = merged.map(entity => entity.id);
  const survivorIds = survivors.map(entity => entity.id);
  const ids = [...mergedIds, ...survivorIds];

  const attributes = await db.attributes.listAttributes(workspace, true);
  const definitionId = survivors[0]!.variant_definition_id;
  const definition =
    definitionId === null ? null : await db.variants.getDefinition(workspace, definitionId);
  // A record without a definition can hold what belongs to a variant level in this tree
  const misplaced = new Set(
    definition && merged[0]!.variant_definition_id === null
      ? attributes
          .filter(attribute => ownerLevel(definition.levels, attribute.id) > 0)
          .map(attribute => attribute.id)
      : []
  );

  const candidates = await db.values.listCandidates(workspace, ids);

  // Values of records outside both trees that point at a record that goes away
  const references: ValueCandidateDb[] = [];
  const pointsAt = (value: unknown) =>
    (Array.isArray(value) ? value : [value]).some(id => tree.pairs.has(id as string));
  const inside = new Set(ids);
  for (const attribute of attributes) {
    if (attribute.type !== 'entity_reference') continue;
    const holders = (await db.values.listAttributeEntityIds(workspace, attribute.id)).filter(
      id => !inside.has(id)
    );
    references.push(
      ...(await db.values.listCandidates(workspace, holders)).filter(
        candidate => candidate.attribute_id === attribute.id && pointsAt(candidate.value)
      )
    );
  }

  const relations = new Map<string, RelationDb>();
  for (const id of ids) {
    for (const relation of await db.relations.listForEntity(workspace, id)) {
      relations.set(relation.id, relation);
    }
  }
  const relationTypes = await db.relations.listTypes(workspace);
  const acyclic = new Map<string, RelationDb[]>();
  for (const type of relationTypes.filter(type => type.acyclic)) {
    acyclic.set(type.code, await db.relations.listByType(workspace, type.code));
  }

  const categories = [];
  for (const id of ids) {
    for (const category of await db.categories.listForEntity(workspace, id)) {
      categories.push({ entity_id: id, category });
    }
  }

  const categoryOverrides = [];
  for (const id of ids) {
    categoryOverrides.push(...(await db.categories.listOverridesForEntity(workspace, id)));
  }

  const links = await db.assetLinks.listLinks(workspace, ids);

  const assets = new Map<string, { kind: AssetKind; name: string }>();
  for (const id of new Set(links.map(link => link.asset_id))) {
    const asset = await db.assets.getAsset(workspace, id);
    if (asset) assets.set(id, { kind: asset.kind, name: asset.name });
  }

  return {
    assets,
    policies: await policiesByAttribute(db, workspace),
    merged,
    survivors,
    tree,
    attributes,
    misplaced,
    candidates,
    references,
    identifiers: await db.externalIdentifiers.listForEntities(workspace, ids),
    catalogs: await db.catalogs.listForEntities(workspace, [mergedId, intoId]),
    assortmentOverrides: await db.catalogs.listOverrides(workspace, ids),
    effectiveCatalogs: await db.catalogs.listEffectiveForEntities(workspace, ids),
    categories,
    categoryOverrides,
    relations: [...relations.values()],
    relationTypes,
    acyclic,
    links,
    hidden: await db.assetLinks.listHidden(workspace, ids),
    roles: await db.assetLinks.listRoles(workspace),
    /** The roles the type of the records accepts. */
    acceptedRoles: await rolesOfType(db, workspace, roots.survivor.entity_type_id)
  };
};

export type MergeSnapshot = Awaited<ReturnType<typeof readSnapshot>>;

/** Changes when anything the choices of a merge were made against changes. */
export const revisionOf = (snapshot: MergeSnapshot) => {
  const sorted = (rows: readonly unknown[]) => rows.map(row => JSON.stringify(row)).toSorted();
  const state = [
    sorted([...snapshot.merged, ...snapshot.survivors]),
    sorted(snapshot.candidates),
    sorted(snapshot.references),
    sorted(snapshot.identifiers),
    sorted(snapshot.catalogs),
    sorted(snapshot.assortmentOverrides),
    sorted(snapshot.effectiveCatalogs),
    sorted(snapshot.categories.map(row => [row.entity_id, row.category.id])),
    sorted(snapshot.categoryOverrides),
    sorted(snapshot.relations),
    sorted(snapshot.links),
    sorted(snapshot.hidden),
    sorted(snapshot.acceptedRoles)
  ];
  return createHash('sha256').update(JSON.stringify(state)).digest('hex');
};
