import type { Access } from '@hyllahq/api-types/permissions';
import { compareForTitle } from '@hyllahq/api-types/titleAttribute';
import { rootOf, valueReachesOf, visibleTo } from '../workspace/recordAccess';
import { ORPCError } from '@orpc/server';
import { attributeIdsOf, loadAttributeSetModel } from '../entities/attributeSets';
import type { DatabaseAdapter } from '../../db/database';
import type { ValueReach } from '../workspace/recordAccess';
import { DatabaseError } from '../../db/databaseError';
import { AttributeValueError } from '@hyllahq/api-types/attributeTypes/definition';
import { type AttributeDefinition, parseAttributeValue } from '../attributes/attributeValues';
import type { EntityDb } from '../entities/db/entitiesDatabase';
import { titleAttributeOf } from '../entities/titleAttribute';
import type { ValueCandidateDb } from '../values/db/valuesDatabase';
import { policiesByAttribute } from '../attributes/attributePolicy';
import { ownWinner, reviewOf } from '../values/overrideReview';
import { loadCatalogOf } from '../values/valueScope';
import {
  applyCatalogRules,
  applyRules,
  entityChain,
  rebuildProjection,
  subtree,
  ValueError
} from '../values/valueService';
import type { VariantLevel } from './db/variantsDatabase';

export class VariantError extends Error {
  constructor(
    message: string,
    readonly kind: 'bad_request' | 'conflict' | 'not_found' = 'bad_request'
  ) {
    super(message);
  }
}

/** Errors about what the caller asked for become API errors; anything else is a server error. */
export const orVariantError = async <T>(promise: Promise<T>): Promise<T> => {
  try {
    return await promise;
  } catch (error) {
    if (error instanceof VariantError) {
      const code = {
        bad_request: 'BAD_REQUEST',
        conflict: 'CONFLICT',
        not_found: 'NOT_FOUND'
      }[error.kind] as 'BAD_REQUEST' | 'CONFLICT' | 'NOT_FOUND';
      throw new ORPCError(code, { message: error.message });
    }
    if (error instanceof ValueError || error instanceof AttributeValueError) {
      throw new ORPCError('BAD_REQUEST', { message: error.message });
    }
    if (error instanceof DatabaseError && error.code === 'unique') {
      throw new ORPCError('CONFLICT', {
        message: 'A sibling with the same axis values exists'
      });
    }
    throw error;
  }
};

/** 0 for a root, 1 for its children, and so on. */
export const entityDepth = async (db: DatabaseAdapter, workspaceId: string, entityId: string) =>
  (await entityChain(db, workspaceId, entityId)).length - 1;

/** Each attribute may be listed once, and only attributes of the family can be listed. */
export const validateLevels = async (
  db: DatabaseAdapter,
  workspaceId: string,
  familyId: string,
  levels: readonly VariantLevel[]
) => {
  if (levels.length === 0) throw new VariantError('A definition needs at least one level');

  const family = await db.entities.getFamily(workspaceId, familyId);
  if (!family) throw new VariantError('Family not found', 'not_found');

  const [attributes, attributeSets] = await Promise.all([
    db.attributes.listAttributes(workspaceId, true),
    loadAttributeSetModel(db, workspaceId)
  ]);
  const byId = new Map(attributes.map(attribute => [attribute.id, attribute]));
  const inFamily = new Set(attributeIdsOf(attributeSets, family.entity_type_id, family.id));

  const seen = new Set<string>();
  for (const [index, level] of levels.entries()) {
    if (level.axes.length === 0) {
      throw new VariantError(`Level ${index + 1} needs at least one axis to tell siblings apart`);
    }
    for (const [attributeId, isAxis] of [
      ...level.axes.map(id => [id, true] as const),
      ...level.attributes.map(id => [id, false] as const)
    ]) {
      const attribute = byId.get(attributeId);
      if (!attribute || attribute.archived) {
        throw new VariantError(`Attribute '${attributeId}' not found`);
      }
      if (seen.has(attributeId)) {
        throw new VariantError(`Attribute '${attribute.code}' can be owned by one level only`);
      }
      seen.add(attributeId);
      if (!inFamily.has(attributeId)) {
        throw new VariantError(`Attribute '${attribute.code}' is not in a group of the family`);
      }
      if (isAxis && (attribute.localizable || attribute.scopable)) {
        throw new VariantError(`Axis '${attribute.code}' cannot vary by locale or channel`);
      }
    }
  }
};

/** The canonical form of a combination of axis values, from stored (parsed) values. */
export const axisKeyOf = (axes: readonly string[], valueFor: (attributeId: string) => unknown) =>
  JSON.stringify(axes.toSorted().map(attributeId => [attributeId, valueFor(attributeId)]));

/** Checks the axis values given for a variant of `level`, and returns their parsed form and key. */
export const parseAxisValues = async (
  db: DatabaseAdapter,
  workspaceId: string,
  level: VariantLevel,
  raw: Record<string, unknown>
) => {
  const given = Object.keys(raw).toSorted();
  const expected = level.axes.toSorted();
  if (given.join() !== expected.join()) {
    throw new VariantError('Axis values must be given for exactly the axes of the level');
  }
  const values = new Map<string, unknown>();
  for (const attributeId of expected) {
    const attribute = await db.attributes.getAttribute(workspaceId, attributeId);
    if (!attribute) throw new VariantError(`Attribute '${attributeId}' not found`);
    values.set(
      attributeId,
      parseAttributeValue(
        {
          type: attribute.type,
          config: attribute.config
        } as AttributeDefinition,
        raw[attributeId]
      ).value
    );
  }
  return { values, key: axisKeyOf(expected, id => values.get(id)) };
};

/** Checks a proposed move against the current tree. */
export const validateVariantMove = async (
  db: DatabaseAdapter,
  workspaceId: string,
  entity: EntityDb,
  parentId: string
) => {
  if (entity.parent_id === null) throw new VariantError('A root cannot be moved');
  const parent = await db.entities.getEntity(workspaceId, parentId);
  if (!parent) throw new VariantError('The new parent was not found', 'not_found');

  if (
    parent.entity_type_id !== entity.entity_type_id ||
    parent.variant_definition_id !== entity.variant_definition_id
  ) {
    throw new VariantError('The new parent must be in a tree with the same variant definition');
  }
  const below = await subtree(db, workspaceId, entity.id);
  if (below.includes(parentId)) {
    throw new VariantError('A variant cannot be moved below itself');
  }
  if (
    (await entityDepth(db, workspaceId, parentId)) + 1 !==
    (await entityDepth(db, workspaceId, entity.id))
  ) {
    throw new VariantError('A variant can only be moved to a parent at the same level');
  }
  return below;
};

/**
 * Moves a variant, with everything below it, to another parent at the same level of the same
 * tree. Its own values go with it; what it inherits changes, so projections are rebuilt.
 */
export const moveVariant = async (
  db: DatabaseAdapter,
  workspaceId: string,
  entityId: string,
  parentId: string
): Promise<EntityDb> =>
  db.core.transaction(async tx => {
    const entity = await tx.entities.getEntityForUpdate(workspaceId, entityId);
    if (!entity) throw new VariantError('Entity not found', 'not_found');
    const below = await validateVariantMove(tx, workspaceId, entity, parentId);
    if (parentId === entity.parent_id) return entity;

    const moved: EntityDb = {
      ...entity,
      parent_id: parentId,
      updated_at: new Date()
    };
    await tx.entities.updateEntity(moved);
    for (const id of below) await rebuildProjection(tx, workspaceId, id);
    await applyRules(tx, { workspaceId }, entityId);
    // It can take those above it into a catalog, and leave those it was below without one
    const parents = await tx.entities.getEntities(workspaceId, [
      parentId,
      ...(entity.parent_id === null ? [] : [entity.parent_id])
    ]);
    const roots = new Set<string>();
    for (const parent of parents) roots.add((await rootOf(tx, parent)).id);
    for (const root of roots) await applyCatalogRules(tx, { workspaceId }, root);
    return moved;
  });

/** One record of a tree, as the API shows it. */
export type TreeItem = {
  id: string;
  parent_id: string | null;
  level: number;
  status: EntityDb['status'];
  title: string | null;
  axis_values: Record<string, unknown>;
  /** Attributes the record sets over a value set on a record above it */
  overrides: number;
  /** Those of `overrides` that nobody has confirmed as they are now */
  unreviewed_overrides: number;
};

/** Break ties between values of the same title attribute independently of database row order. */
const compareTitleValues = (a: ValueCandidateDb, b: ValueCandidateDb) =>
  a.locale.localeCompare(b.locale) ||
  a.channel.localeCompare(b.channel) ||
  a.catalog.localeCompare(b.catalog) ||
  a.source.localeCompare(b.source);

/**
 * The title of each entity: its active value of the title attribute of its type, or else its first
 * active text value, key attributes first; null if none.
 */
export const readTitles = async (
  db: DatabaseAdapter,
  workspaceId: string,
  ids: string[],
  reachOf: (entityId: string) => ValueReach = () => () => true
): Promise<Map<string, string | null>> => {
  const [allCandidates, attributes, chosenTitles] = await Promise.all([
    db.values.listCandidates(workspaceId, ids),
    db.attributes.listAttributes(workspaceId, true),
    db.entities.listTitleAttributes(workspaceId)
  ]);
  const candidates = allCandidates
    .filter(candidate => reachOf(candidate.entity_id)(candidate.attribute_id, candidate.locale))
    .sort(compareTitleValues);
  const textAttributes = attributes.filter(attribute => attribute.type === 'text');
  const rankFor = (chosenId: string | null) =>
    new Map(
      [...textAttributes]
        .sort(compareForTitle(chosenId))
        .map((attribute, index) => [attribute.id, index])
    );
  const automatic = rankFor(null);
  const rankByType = new Map(
    chosenTitles.map(({ entity_type_id, attribute_id }) => [entity_type_id, rankFor(attribute_id)])
  );
  const typeOf = new Map(
    (chosenTitles.length === 0 ? [] : await db.entities.getEntities(workspaceId, ids)).map(
      entity => [entity.id, entity.entity_type_id]
    )
  );
  const titles = new Map<string, string | null>(ids.map(id => [id, null]));
  const best = new Map<string, number>();
  for (const candidate of candidates) {
    const id = candidate.entity_id;
    const rank = (rankByType.get(typeOf.get(id) ?? '') ?? automatic).get(candidate.attribute_id);
    if (candidate.state !== 'active' || typeof candidate.value !== 'string') continue;
    if (rank === undefined || rank >= (best.get(id) ?? Infinity)) continue;
    best.set(id, rank);
    titles.set(id, candidate.value);
  }
  return titles;
};

/**
 * The whole tree the entity belongs to, root first. A record without a definition is a tree of
 * one. Titles are those of `readTitles`.
 */
export const readTree = async (
  db: DatabaseAdapter,
  workspaceId: string,
  entityId: string,
  readable: ValueReach = () => true,
  access?: Access
) => {
  const chain = await entityChain(db, workspaceId, entityId);
  const rootId = chain[chain.length - 1]!;
  const root = (await db.entities.getEntity(workspaceId, rootId))!;
  const ids = await subtree(db, workspaceId, rootId);
  const entities = new Map<string, EntityDb>();
  for (const id of ids) entities.set(id, (await db.entities.getEntity(workspaceId, id))!);

  const definition =
    root.variant_definition_id === null
      ? null
      : await db.variants.getDefinition(workspaceId, root.variant_definition_id);
  const [allCandidates, attributes, titleAttributeId] = await Promise.all([
    db.values.listCandidates(workspaceId, ids),
    db.attributes.listAttributes(workspaceId, true),
    titleAttributeOf(db, workspaceId, root.entity_type_id)
  ]);
  const visible =
    access === undefined
      ? [...entities.values()]
      : await visibleTo(db, access, [...entities.values()]);
  const visibleIds = new Set(visible.map(entity => entity.id));
  const reaches =
    access === undefined
      ? undefined
      : await valueReachesOf(db, access, workspaceId, [...visibleIds]);
  const candidates = allCandidates.filter(
    candidate =>
      visibleIds.has(candidate.entity_id) &&
      (reaches?.(candidate.entity_id) ?? readable)(candidate.attribute_id, candidate.locale)
  );

  const levelOf = (id: string) => {
    let level = 0;
    for (let parent = entities.get(id)!.parent_id; parent !== null; level++) {
      parent = entities.get(parent)!.parent_id;
    }
    return level;
  };
  const titleRank = new Map(
    attributes
      .filter(attribute => attribute.type === 'text')
      .sort(compareForTitle(titleAttributeId))
      .map((attribute, index) => [attribute.id, index])
  );
  const active = candidates.filter(candidate => candidate.state === 'active');
  const attributesOf = Map.groupBy(active, candidate => candidate.entity_id);
  /** Whether every value the record shows of its own for the attribute is confirmed. */
  const reviews = allCandidates.some(candidate => candidate.reviewed_at !== null)
    ? {
        locales: await db.locales.listLocales(workspaceId),
        policies: await policiesByAttribute(db, workspaceId),
        catalogOf: await loadCatalogOf(db, workspaceId),
        byAttribute: Map.groupBy(allCandidates, candidate => candidate.attribute_id)
      }
    : null;
  const isReviewed = (id: string, attributeId: string) => {
    if (reviews === null) return false;
    const path: string[] = [];
    for (let at: string | null = id; at !== null; at = entities.get(at)!.parent_id) path.push(at);
    const policy = reviews.policies.get(attributeId);
    const shown = (attributesOf.get(id) ?? [])
      .filter(candidate => candidate.attribute_id === attributeId)
      .flatMap(scope => {
        const request = {
          chain: path,
          candidates: reviews.byAttribute.get(attributeId) ?? [],
          locales: reviews.locales,
          catalog: reviews.catalogOf(scope),
          ...(policy ? { sources: policy.sources } : {})
        };
        const winner = ownWinner(request, scope);
        return winner ? [reviewOf(request, winner)] : [];
      });
    return shown.length > 0 && shown.every(review => review !== null);
  };
  const overridesOf = (id: string) => {
    const above = new Set<string>();
    for (
      let parent = entities.get(id)!.parent_id;
      parent !== null;
      parent = entities.get(parent)!.parent_id
    ) {
      for (const candidate of attributesOf.get(parent) ?? []) above.add(candidate.attribute_id);
    }
    return [
      ...new Set(
        (attributesOf.get(id) ?? [])
          .map(candidate => candidate.attribute_id)
          .filter(attributeId => above.has(attributeId))
      )
    ];
  };

  const items = ids
    .filter(id => visibleIds.has(id))
    .map((id): TreeItem => {
      const level = levelOf(id);
      const axes = new Set(level === 0 ? [] : (definition?.levels[level - 1]?.axes ?? []));
      const own = active.filter(candidate => candidate.entity_id === id);
      const titles = own
        .filter(candidate => typeof candidate.value === 'string')
        .filter(candidate => titleRank.has(candidate.attribute_id))
        .sort(
          (a, b) =>
            titleRank.get(a.attribute_id)! - titleRank.get(b.attribute_id)! ||
            compareTitleValues(a, b)
        );
      const overrides = overridesOf(id);
      return {
        id,
        parent_id: entities.get(id)!.parent_id,
        level,
        status: entities.get(id)!.status,
        title: (titles[0]?.value as string | undefined) ?? null,
        axis_values: Object.fromEntries(
          own
            .filter(candidate => axes.has(candidate.attribute_id))
            .map(candidate => [candidate.attribute_id, candidate.value])
        ),
        overrides: overrides.length,
        unreviewed_overrides: overrides.filter(attributeId => !isReviewed(id, attributeId)).length
      };
    });
  return {
    root_id: rootId,
    variant_definition_id: root.variant_definition_id,
    items
  };
};
