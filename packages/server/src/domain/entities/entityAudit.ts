import type { DatabaseAdapter } from '../../db/database';
import { recordAudit } from '../audit/auditService';
import {
  openChangeSet,
  recordHistory,
  type ChangeSetHandle,
  type HistoryInput
} from '../history/historyService';
import type { EntityDb } from './db/entitiesDatabase';

/** The catalogs of a root record as they are logged, by code. Leave out when not known. */
export type AuditedCatalogs = readonly string[] | undefined;

/**
 * The record as it is logged: what identifies it and where it sits, never its values. The
 * catalogs are included only when the caller knows them.
 */
export const entityState = (entity: EntityDb | undefined, catalogs: AuditedCatalogs) =>
  entity && {
    entity_type_id: entity.entity_type_id,
    family_id: entity.family_id,
    parent_id: entity.parent_id,
    variant_definition_id: entity.variant_definition_id,
    axis_key: entity.axis_key,
    status: entity.status,
    ...(catalogs === undefined ? {} : { catalog_codes: [...catalogs].sort() })
  };

/** The fields of a record that a version holds, by name. */
export const HISTORY_FIELDS = [
  'entity_type_id',
  'family_id',
  'parent_id',
  'variant_definition_id',
  'axis_key',
  'status'
] as const;

type LoggedOverride = { catalog_code: string; included: boolean; by_rule: boolean };

export const recordEntityEvent = async (
  tx: DatabaseAdapter,
  context: { workspaceId: string; actor: string; changeSet?: ChangeSetHandle },
  action: 'create' | 'update' | 'delete' | 'move',
  before: EntityDb | undefined,
  after: EntityDb | undefined,
  catalogs: {
    before?: AuditedCatalogs;
    after?: AuditedCatalogs;
    overridesBefore?: readonly LoggedOverride[];
    overridesAfter?: readonly LoggedOverride[];
  } = {}
) => {
  const entity = (after ?? before)!;
  const changeSet = context.changeSet ?? (await openChangeSet(tx, context));
  const history: HistoryInput[] = HISTORY_FIELDS.map(field => ({
    entityId: entity.id,
    kind: 'field' as const,
    targetKey: field,
    old: before?.[field] ?? null,
    new: after?.[field] ?? null
  }));
  const settings = (overrides: typeof catalogs.overridesBefore, codes: AuditedCatalogs) =>
    new Map<string, boolean | 'rule'>(
      overrides?.map(row => [row.catalog_code, row.by_rule ? 'rule' : row.included] as const) ??
        (codes ?? []).map(code => [code, true] as const)
    );
  const was = settings(catalogs.overridesBefore, catalogs.before);
  const is = settings(catalogs.overridesAfter, catalogs.after);
  for (const code of new Set([...was.keys(), ...is.keys()])) {
    history.push({
      entityId: entity.id,
      kind: 'catalog',
      targetKey: code,
      old: was.get(code) ?? null,
      new: is.get(code) ?? null
    });
  }
  await recordHistory(tx, changeSet, history);
  await recordAudit(tx, { ...context, changeSet }, [
    {
      kind: 'entity',
      targetId: entity.id,
      label: entity.id,
      action,
      entityId: entity.id,
      old: before && {
        ...entityState(before, catalogs.before),
        ...(catalogs.overridesBefore && { catalog_overrides: catalogs.overridesBefore })
      },
      new: after && {
        ...entityState(after, catalogs.after),
        ...(catalogs.overridesAfter && { catalog_overrides: catalogs.overridesAfter })
      }
    }
  ]);
};
