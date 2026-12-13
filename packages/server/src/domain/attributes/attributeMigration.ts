import { isDeepStrictEqual } from 'node:util';
import {
  type AttributeMigrationReport,
  attributeConfigSchemas,
  type AttributeType
} from '@hyllahq/api-types/attributesContract';
import type { DatabaseAdapter } from '../../db/database';
import { recordAudit, snapshot } from '../audit/auditService';
import { reconcileOpenConflicts } from '../conflicts/conflictService';
import { openChangeSet } from '../history/historyService';
import type { ValueCandidateDb } from '../values/db/valuesDatabase';
import { rebuildProjection, recordValueChange, removeValue, subtree } from '../values/valueService';
import { attributeConfigChangeProblem } from './attributeConfig';
import {
  type AttributeDefinition,
  AttributeValueError,
  parseAttributeValue
} from './attributeValues';
import type { AttributeDb } from './db/attributesDatabase';

export type AttributeMigrationChange = {
  type?: AttributeType | undefined;
  config?: Record<string, unknown> | undefined;
  localizable?: boolean | undefined;
  scopable?: boolean | undefined;
};

type Problem = AttributeMigrationReport['problems'][number];

type Converted = {
  candidate: ValueCandidateDb;
  value: unknown;
  number: number | null;
};

type Plan = {
  report: AttributeMigrationReport;
  /** Values that cannot stay, with the reason. */
  discard: ValueCandidateDb[];
  convert: Converted[];
  type: AttributeType;
  config: Record<string, unknown>;
  localizable: boolean;
  scopable: boolean;
};

const TEXTUAL: readonly string[] = ['text', 'rich_text'];

/**
 * The raw form of a value in another type, to be checked against the new type. Undefined when the
 * types have no sensible conversion. What it returns still has to pass `parseAttributeValue`.
 */
export const convertValue = (from: string, to: string, value: unknown): unknown => {
  if (from === to) return value;
  const textual = TEXTUAL.includes(from);
  if (textual && TEXTUAL.includes(to)) return value;
  if (from === 'number' && (TEXTUAL.includes(to) || to === 'select')) return String(value);
  if (from === 'boolean' && TEXTUAL.includes(to)) return String(value);
  if (from === 'select' && TEXTUAL.includes(to)) return value;
  if (from === 'date' && TEXTUAL.includes(to)) return value;
  if (from === 'multi_select' && TEXTUAL.includes(to)) {
    return Array.isArray(value) ? value.join(', ') : undefined;
  }
  if (from === 'select' && to === 'multi_select') return [value];
  if (from === 'multi_select' && to === 'select') {
    return Array.isArray(value) && value.length === 1 ? value[0] : undefined;
  }
  if (textual && typeof value === 'string') {
    if (to === 'number') return /^-?\d+(\.\d+)?$/.test(value.trim()) ? Number(value) : undefined;
    if (to === 'boolean') return value === 'true' ? true : value === 'false' ? false : undefined;
    if (to === 'date' || to === 'select') return value;
    if (to === 'multi_select') return [value];
  }
  return undefined;
};

const describe = (candidate: ValueCandidateDb) => ({
  entity_id: candidate.entity_id,
  locale: candidate.locale,
  channel: candidate.channel,
  source: candidate.source
});

const plan = async (
  db: DatabaseAdapter,
  workspaceId: string,
  attribute: AttributeDb,
  change: AttributeMigrationChange
): Promise<Plan> => {
  const type = change.type ?? (attribute.type as AttributeType);
  const localizable = change.localizable ?? attribute.localizable;
  const scopable = change.scopable ?? attribute.scopable;
  const typeChanges = type !== attribute.type;
  const problems: Problem[] = [];
  const blocked = (message: string) => problems.push({ kind: 'blocked', message });

  let config = attribute.config;
  if (typeChanges && change.config === undefined) {
    blocked('The settings of the new type are required when the type changes');
  }
  if (change.config !== undefined) {
    const parsed = attributeConfigSchemas[type].safeParse(change.config);
    if (parsed.success) {
      config = parsed.data as Record<string, unknown>;
      if (!typeChanges) {
        const message = await attributeConfigChangeProblem(db, workspaceId, attribute, config);
        if (message) blocked(message);
      }
    } else {
      blocked(parsed.error.issues.map(issue => issue.message).join('; '));
    }
  }
  if (!typeChanges && localizable === attribute.localizable && scopable === attribute.scopable) {
    blocked('Nothing to migrate: the type and the locale and channel settings are unchanged');
  }

  if (typeChanges) {
    for (const definition of await db.variants.listDefinitions(workspaceId)) {
      if (definition.levels.some(level => level.axes.includes(attribute.id))) {
        blocked(
          `The attribute is an axis of variant definition '${definition.code}', so its type cannot change`
        );
      }
    }
  }

  const entityIds = await db.values.listAttributeEntityIds(workspaceId, attribute.id);
  const candidates = (await db.values.listCandidates(workspaceId, entityIds)).filter(
    candidate => candidate.attribute_id === attribute.id
  );
  const definition = { type, config } as AttributeDefinition;

  const discard: ValueCandidateDb[] = [];
  const convert: Converted[] = [];
  for (const candidate of candidates) {
    if (!localizable && candidate.locale !== '') {
      discard.push(candidate);
      problems.push({
        kind: 'misplaced_value',
        ...describe(candidate),
        message: `Set for locale '${candidate.locale}', which the attribute will no longer have`
      });
    } else if (!scopable && candidate.channel !== '') {
      discard.push(candidate);
      problems.push({
        kind: 'misplaced_value',
        ...describe(candidate),
        message: `Set for channel '${candidate.channel}', which the attribute will no longer have`
      });
    } else if (typeChanges) {
      const raw = convertValue(attribute.type, type, candidate.value);
      try {
        if (raw === undefined) throw new AttributeValueError('No conversion to the new type');
        const parsed = parseAttributeValue(definition, raw);
        convert.push({ candidate, value: parsed.value, number: parsed.number });
      } catch (error) {
        if (!(error instanceof AttributeValueError)) throw error;
        discard.push(candidate);
        problems.push({
          kind: 'incompatible_value',
          ...describe(candidate),
          message: error.message
        });
      }
    }
  }

  return {
    report: {
      value_count: candidates.length,
      convert_count: convert.length,
      problems,
      blocking: problems.some(problem => problem.kind === 'blocked')
    },
    discard,
    convert,
    type,
    config,
    localizable,
    scopable
  };
};

/** What the change would do to the stored values. Writes nothing. */
export const previewAttributeMigration = async (
  db: DatabaseAdapter,
  workspaceId: string,
  attribute: AttributeDb,
  change: AttributeMigrationChange
) => (await plan(db, workspaceId, attribute, change)).report;

/**
 * Applies the change in the caller's transaction, including values, projections, history and audit.
 * Nothing changes when the plan is blocking or requires permission to discard values.
 */
export const applyAttributeMigration = async (
  tx: DatabaseAdapter,
  workspaceId: string,
  attribute: AttributeDb,
  change: AttributeMigrationChange,
  { discardIncompatible }: { discardIncompatible: boolean },
  actor: string | null
): Promise<AttributeMigrationReport & { applied: boolean }> => {
  const { report, discard, convert, type, config, localizable, scopable } = await plan(
    tx,
    workspaceId,
    attribute,
    change
  );
  if (report.blocking || (discard.length > 0 && !discardIncompatible)) {
    return { ...report, applied: false };
  }

  const message = 'Attribute migration';
  for (const candidate of discard) {
    await removeValue(
      tx,
      { workspaceId, actor, message },
      {
        entityId: candidate.entity_id,
        attributeId: attribute.id,
        locale: candidate.locale,
        channel: candidate.channel,
        source: candidate.source
      }
    );
  }

  const now = new Date();
  // A converted value keeps its provenance: it is the same value, written by the same source
  for (const { candidate, value, number } of convert) {
    await tx.values.upsertCandidate({
      ...candidate,
      value,
      number,
      updated_at: now
    });
  }
  await reconcileOpenConflicts(tx, workspaceId, attribute.id, now);
  const updated: AttributeDb = {
    ...attribute,
    type,
    config,
    localizable,
    scopable
  };
  if (type !== attribute.type) {
    await tx.attributes.setAttributeType(workspaceId, attribute.id, type, config, now);
  }
  await tx.attributes.updateAttribute({ ...updated, updated_at: now });

  const affected = new Set<string>();
  for (const candidate of [...discard, ...convert.map(item => item.candidate)]) {
    for (const id of await subtree(tx, workspaceId, candidate.entity_id)) affected.add(id);
  }
  for (const id of affected) await rebuildProjection(tx, workspaceId, id);

  const changeSet = await openChangeSet(tx, { workspaceId, actor, message });
  await recordAudit(tx, { workspaceId, actor, message, changeSet }, [
    {
      kind: 'attribute',
      targetId: attribute.id,
      label: attribute.code,
      action: 'migrate',
      old: snapshot(attribute),
      new: snapshot(updated, {
        converted_values: convert.length,
        discarded_values: discard.length
      })
    },
    ...convert.map(({ candidate, value }) => ({
      kind: 'value' as const,
      targetId: attribute.id,
      label: attribute.code,
      action: 'update' as const,
      entityId: candidate.entity_id,
      old: {
        locale: candidate.locale,
        channel: candidate.channel,
        source: candidate.source,
        state: candidate.state,
        value: candidate.value
      },
      new: {
        locale: candidate.locale,
        channel: candidate.channel,
        source: candidate.source,
        state: candidate.state,
        value
      }
    }))
  ]);
  for (const { candidate, value } of convert) {
    if (isDeepStrictEqual(candidate.value, value)) continue;
    await recordValueChange(tx, changeSet, candidate, candidate, { state: candidate.state, value });
  }
  return { ...report, applied: true };
};
