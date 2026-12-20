import { sameScope, scopeOfAddress } from '../values/valueScope';
import { recordAudit, snapshot } from '../audit/auditService';
import type { MigrationReport } from '@hyllahq/api-types/variantDefinitionsContract';
import type { DatabaseAdapter } from '../../db/database';
import type { EntityDb } from '../entities/db/entitiesDatabase';
import type { ValueCandidateDb } from '../values/db/valuesDatabase';
import { rebuildProjection, removeValue } from '../values/valueService';
import { ownerLevel, type VariantDefinitionDb, type VariantLevel } from './db/variantsDatabase';
import { axisKeyOf, validateLevels } from './variantTree';

type Problem = MigrationReport['problems'][number];

type Plan = {
  report: MigrationReport;
  entities: EntityDb[];
  /** The axis key each variant gets under the new levels. */
  keys: Map<string, string>;
  misplaced: ValueCandidateDb[];
};

/** The entities of the trees that use the definition, with the depth of each. */
const loadTrees = async (db: DatabaseAdapter, definition: VariantDefinitionDb) => {
  const entities = (
    await db.entities.listEntities(definition.workspace_id, {
      family_id: definition.family_id
    })
  ).filter(entity => entity.variant_definition_id === definition.id);

  const byId = new Map(entities.map(entity => [entity.id, entity]));
  const depths = new Map<string, number>();
  const depthOf = (entity: EntityDb): number => {
    const known = depths.get(entity.id);
    if (known !== undefined) return known;
    const parent = entity.parent_id === null ? undefined : byId.get(entity.parent_id);
    const depth = parent ? depthOf(parent) + 1 : 0;
    depths.set(entity.id, depth);
    return depth;
  };
  for (const entity of entities) depthOf(entity);
  return { entities, depths };
};

/** Works out what new levels would do to the existing trees, without writing anything. */
const plan = async (
  db: DatabaseAdapter,
  definition: VariantDefinitionDb,
  levels: readonly VariantLevel[]
): Promise<Plan> => {
  await validateLevels(db, definition.workspace_id, definition.family_id, levels);

  const { entities, depths } = await loadTrees(db, definition);
  const candidates = await db.values.listCandidates(
    definition.workspace_id,
    entities.map(entity => entity.id)
  );
  const problems: Problem[] = [];
  const keys = new Map<string, string>();
  const misplaced: ValueCandidateDb[] = [];

  const unscopedValue = (entityId: string, attributeId: string) => {
    const matches = candidates.filter(
      candidate =>
        candidate.entity_id === entityId &&
        candidate.attribute_id === attributeId &&
        sameScope(candidate, scopeOfAddress({})) &&
        candidate.state === 'active'
    );
    return (matches.find(candidate => candidate.source === 'ui') ?? matches[0])?.value;
  };

  const siblingKeys = new Map<string, string>();
  for (const entity of entities) {
    const depth = depths.get(entity.id) ?? 0;
    if (depth === 0) continue;

    const level = levels[depth - 1];
    if (!level) {
      problems.push({
        entity_id: entity.id,
        kind: 'level_removed',
        message: `The entity is at level ${depth}, which the new levels do not have`
      });
      continue;
    }

    const missing = level.axes.filter(axis => unscopedValue(entity.id, axis) === undefined);
    for (const attributeId of missing) {
      problems.push({
        entity_id: entity.id,
        kind: 'axis_missing',
        attribute_id: attributeId,
        message: 'The entity has no value for an axis of its new level'
      });
    }
    if (missing.length > 0) continue;

    const key = axisKeyOf(level.axes, axis => unscopedValue(entity.id, axis));
    keys.set(entity.id, key);
    const siblingId = `${entity.parent_id}\u0000${key}`;
    if (siblingKeys.has(siblingId)) {
      problems.push({
        entity_id: entity.id,
        kind: 'axis_collision',
        message: 'A sibling has the same axis values under the new levels'
      });
    }
    siblingKeys.set(siblingId, entity.id);
  }

  const levelRemoved = new Set(
    problems.filter(problem => problem.kind === 'level_removed').map(problem => problem.entity_id)
  );
  const overridable = new Set(
    (await db.attributes.listAttributes(definition.workspace_id, true))
      .filter(attribute => attribute.overridable)
      .map(attribute => attribute.id)
  );
  const isAxis = (attributeId: string) => levels.some(level => level.axes.includes(attributeId));
  for (const candidate of candidates) {
    if (levelRemoved.has(candidate.entity_id)) continue;
    const depth = depths.get(candidate.entity_id) ?? 0;
    const owner = ownerLevel(levels, candidate.attribute_id);
    const isOverride =
      overridable.has(candidate.attribute_id) && depth > owner && !isAxis(candidate.attribute_id);
    if (owner !== depth && !isOverride) {
      misplaced.push(candidate);
      problems.push({
        entity_id: candidate.entity_id,
        kind: 'misplaced_value',
        attribute_id: candidate.attribute_id,
        message: `The value is at level ${depth}, but the attribute is owned by level ${owner}`
      });
    }
  }

  return {
    report: {
      entity_count: entities.length,
      problems,
      blocking: problems.some(problem => problem.kind !== 'misplaced_value')
    },
    entities,
    keys,
    misplaced
  };
};

/** What changing the levels would do to the existing trees. Writes nothing. */
export const previewMigration = async (
  db: DatabaseAdapter,
  definition: VariantDefinitionDb,
  levels: readonly VariantLevel[]
): Promise<MigrationReport> => (await plan(db, definition, levels)).report;

/**
 * Applies new levels to the existing trees in one transaction. Nothing changes when the preview
 * is blocking, or when values would be left at a level that does not own them and the caller did
 * not ask to discard them.
 */
export const applyMigration = async (
  db: DatabaseAdapter,
  definition: VariantDefinitionDb,
  levels: VariantLevel[],
  { discardMisplacedValues }: { discardMisplacedValues: boolean },
  actor: string | null
): Promise<MigrationReport & { applied: boolean }> =>
  db.core.transaction(async tx => {
    const { report, entities, keys, misplaced } = await plan(tx, definition, levels);
    if (report.blocking || (misplaced.length > 0 && !discardMisplacedValues)) {
      return { ...report, applied: false };
    }

    const workspaceId = definition.workspace_id;
    for (const candidate of misplaced) {
      await removeValue(
        tx,
        { workspaceId, actor, message: 'Variant definition migration' },
        {
          entityId: candidate.entity_id,
          attributeId: candidate.attribute_id,
          locale: candidate.locale,
          catalog: candidate.catalog,
          channel: candidate.channel,
          source: candidate.source
        }
      );
    }

    // Clear before setting, so that keys moving between siblings cannot collide halfway
    const now = new Date();
    const variants = entities.filter(entity => keys.has(entity.id));
    for (const entity of variants) {
      await tx.entities.updateEntity({
        ...entity,
        axis_key: null,
        updated_at: now
      });
    }
    await tx.variants.updateDefinition({
      id: definition.id,
      workspace_id: workspaceId,
      label: definition.label,
      levels,
      updated_at: now
    });
    for (const entity of variants) {
      await tx.entities.updateEntity({
        ...entity,
        axis_key: keys.get(entity.id) ?? null,
        updated_at: now
      });
    }
    for (const entity of entities) await rebuildProjection(tx, workspaceId, entity.id);
    await recordAudit(tx, { workspaceId, actor, message: 'Variant definition migration' }, [
      {
        kind: 'variant_definition',
        targetId: definition.id,
        label: definition.code,
        action: 'migrate',
        old: snapshot(definition),
        new: snapshot({ ...definition, levels })
      }
    ]);
    return { ...report, applied: true };
  });
