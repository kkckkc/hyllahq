import type { DatabaseAdapter } from '../../db/database';
import { recordAudit } from '../audit/auditService';
import type { EntityDb } from './db/entitiesDatabase';

/** The catalogs of a root record as they are logged, by code. Leave out when not known. */
export type AuditedCatalogs = readonly string[] | undefined;

/**
 * The record as it is logged: what identifies it and where it sits, never its values. The
 * catalogs are included only when the caller knows them.
 */
const entityState = (entity: EntityDb | undefined, catalogs: AuditedCatalogs) =>
  entity && {
    entity_type_id: entity.entity_type_id,
    family_id: entity.family_id,
    parent_id: entity.parent_id,
    variant_definition_id: entity.variant_definition_id,
    axis_key: entity.axis_key,
    status: entity.status,
    ...(catalogs === undefined ? {} : { catalog_codes: [...catalogs].sort() })
  };

export const recordEntityEvent = async (
  tx: DatabaseAdapter,
  context: { workspaceId: string; actor: string },
  action: 'create' | 'update' | 'delete' | 'move',
  before: EntityDb | undefined,
  after: EntityDb | undefined,
  catalogs: { before?: AuditedCatalogs; after?: AuditedCatalogs } = {}
) => {
  const entity = (after ?? before)!;
  await recordAudit(tx, context, [
    {
      kind: 'entity',
      targetId: entity.id,
      label: entity.id,
      action,
      entityId: entity.id,
      old: entityState(before, catalogs.before),
      new: entityState(after, catalogs.after)
    }
  ]);
};
