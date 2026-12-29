import type { AssortmentMode } from '@hyllahq/api-types/catalogsContract';
import { type Access, authorize, scopeOf } from '@hyllahq/api-types/permissions';
import { ORPCError } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import { found } from '../../utils/orpcHelpers';
import { recordEntityEvent } from '../entities/entityAudit';
import type { ChangeSetHandle } from '../history/historyService';
import { applyCatalogRules } from '../values/valueService';
import { recordCatalogs, requireRecordRight, rootOf } from '../workspace/recordAccess';
import { criterionFor, settleRecord } from './catalogRules';
import type { CatalogDb } from './db/catalogsDatabase';

/** What a record shows of a catalog it can be in. */
const toCatalogName = ({ workspace_id, code, label }: CatalogDb) => ({
  workspace: workspace_id,
  code,
  label
});

export type AssortmentContext = {
  workspaceId: string;
  actor: string;
  token?: string | null;
  source?: string;
  access: Access;
  changeSet?: ChangeSetHandle;
};

/** A user whose access is limited to some catalogs can only add records to, or take them from, those. */
export const requireCatalogReach = (access: Access, catalog: string) => {
  const reach = scopeOf(access, 'data.edit');
  if (reach !== 'all' && !reach.includes(catalog)) {
    throw new ORPCError('FORBIDDEN', {
      message: 'You do not have access to that catalog'
    });
  }
};

/**
 * Sets whether a record is in a catalog, in the transaction `tx`. A product that the conditions of
 * the catalog are about can be kept out of it, and with `inherit` follows them again at once.
 */
export const changeAssortment = async (
  tx: DatabaseAdapter,
  context: AssortmentContext,
  id: string,
  code: string,
  mode: AssortmentMode,
  /** `checkRight: false` when the caller has already checked the right on the record. */
  options: { requireExisting?: boolean; checkReach?: boolean; checkRight?: boolean } = {}
) => {
  const workspace = context.workspaceId;
  const { access } = context;
  const entity = found(await tx.entities.getEntity(workspace, id), 'Entity not found');
  const root = await rootOf(tx, entity);
  await tx.catalogs.lockAssortment(workspace, root.id);
  if (options.checkRight ?? true)
    await requireRecordRight(tx, access, workspace, id, 'data.edit', true);
  if (options.checkReach ?? true) requireCatalogReach(access, code);
  const catalog = found(
    await tx.catalogs.getCatalogForAssignment(workspace, code),
    'Catalog not found'
  );
  const before = await tx.catalogs.listOverrides(workspace, [id]);
  const current = before.find(row => row.catalog_code === code);
  const old = current === undefined || current.by_rule ? null : current.included;
  const ruled = criterionFor(catalog, entity) !== undefined;
  if (entity.parent_id === null && mode === 'inherit' && !ruled) {
    throw new ORPCError('BAD_REQUEST', { message: 'A root record has no parent to inherit from' });
  }
  const next =
    mode === 'include'
      ? true
      : mode === 'exclude' && (entity.parent_id !== null || ruled)
        ? false
        : null;
  if (options.requireExisting && entity.parent_id === null && current?.included !== true) {
    throw new ORPCError('NOT_FOUND', { message: 'The record is not in the catalog' });
  }
  if (old === next && (next !== null || ruled || current === undefined)) return catalog;
  await tx.catalogs.setOverride(workspace, id, code, next);
  const after = await tx.catalogs.listOverrides(workspace, [id]);
  const { access: _access, ...audit } = context;
  await recordEntityEvent(tx, audit, 'update', entity, entity, {
    before: before.filter(row => row.included).map(row => row.catalog_code),
    after: after.filter(row => row.included).map(row => row.catalog_code),
    overridesBefore: before,
    overridesAfter: after
  });
  if (next === null) await settleRecord(tx, audit, entity, catalog);
  await applyCatalogRules(tx, audit, root.id);
  return catalog;
};

/** The catalogs of a record with how each is set on it and whether the user may change it. */
export const assortmentSettings = async (
  db: DatabaseAdapter,
  access: Access,
  workspace: string,
  id: string
) => {
  const entity = found(await db.entities.getEntity(workspace, id), 'Entity not found');
  const chain = [entity.id];
  let parentId = entity.parent_id;
  while (parentId !== null) {
    const parent = found(await db.entities.getEntity(workspace, parentId), 'Entity not found');
    chain.push(parent.id);
    parentId = parent.parent_id;
  }
  const [catalogs, overrides, effective] = await Promise.all([
    db.catalogs.listCatalogs(workspace),
    db.catalogs.listOverrides(workspace, chain),
    recordCatalogs(db, workspace, id)
  ]);
  const reach = scopeOf(access, 'data.edit');
  const editable = authorize(access, 'data.edit', { catalogs: effective ?? [] });
  return catalogs.map(catalog => {
    const byId = new Map(
      overrides.filter(row => row.catalog_code === catalog.code).map(row => [row.entity_id, row])
    );
    const own = byId.get(entity.id);
    const above = chain
      .slice(1)
      .map(chainId => byId.get(chainId))
      .find(row => row !== undefined);
    const ruled = criterionFor(catalog, entity) !== undefined;
    const included = effective?.includes(catalog.code) ?? false;
    return {
      ...toCatalogName(catalog),
      mode:
        own !== undefined && !own.by_rule
          ? own.included
            ? ('include' as const)
            : ('exclude' as const)
          : ruled || entity.parent_id !== null
            ? ('inherit' as const)
            : ('exclude' as const),
      inherited: above?.included ?? false,
      follows_rule: ruled,
      by_rule: included && ((own ?? above)?.by_rule ?? false),
      included,
      editable: editable && (reach === 'all' || reach.includes(catalog.code))
    };
  });
};
