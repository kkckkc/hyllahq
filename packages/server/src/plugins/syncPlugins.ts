import { markReadinessStale } from '../domain/readiness/markStale';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { DatabaseAdapter } from '../db/database';
import {
  attributeConfigChangeProblem,
  attributeConfigProblem,
  parseAttributeConfig
} from '../domain/attributes/attributeConfig';
import type { AttributeDb, AttributeGroupDb } from '../domain/attributes/db/attributesDatabase';
import { recordAudit, snapshot } from '../domain/audit/auditService';
import { createEntityTypeRegistry } from '../domain/entities/entityTypeRegistry';
import { rebuildAttributeProjections } from '../domain/values/valueService';
import type { PluginAttribute, PluginAttributeGroup, ServerPlugin } from './serverPlugin';

const ownedBy = (item: { scope_kind: string; scope_id: string | null }, plugin: string) =>
  item.scope_kind === 'plugin' && item.scope_id === plugin;

const syncGroup = async (
  tx: DatabaseAdapter,
  workspaceId: string,
  plugin: string,
  declared: PluginAttributeGroup,
  existing: AttributeGroupDb | undefined
) => {
  const code = `${plugin}.${declared.code}`;
  const now = new Date();
  if (existing) {
    if (!ownedBy(existing, plugin)) throw new Error(`Group '${code}' belongs to another owner`);
    if (existing.label === declared.label) return existing;
    const updated = { ...existing, label: declared.label, updated_at: now };
    await tx.attributes.updateGroup(updated);
    await recordAudit(tx, { workspaceId }, [
      {
        kind: 'attribute_group',
        targetId: updated.id,
        label: code,
        action: 'update',
        old: snapshot(existing),
        new: snapshot(updated)
      }
    ]);
    return updated;
  }
  const created: AttributeGroupDb = {
    id: randomUUID(),
    workspace_id: workspaceId,
    code,
    label: declared.label,
    labels: {},
    scope_kind: 'plugin',
    scope_id: plugin,
    sort_order: await tx.attributes.nextGroupSortOrder(workspaceId),
    sources: null,
    created_at: now,
    updated_at: now
  };
  await tx.attributes.createGroup(created);
  await recordAudit(tx, { workspaceId }, [
    {
      kind: 'attribute_group',
      targetId: created.id,
      label: code,
      action: 'create',
      new: snapshot(created)
    }
  ]);
  return created;
};

const readConfig = async (
  tx: DatabaseAdapter,
  workspaceId: string,
  code: string,
  declared: PluginAttribute
) => {
  const parsed = parseAttributeConfig(declared.type, declared.config);
  const problem =
    'problem' in parsed
      ? parsed.problem
      : await attributeConfigProblem(tx, workspaceId, declared.type, parsed.config);
  if (problem !== undefined || 'problem' in parsed) {
    throw new Error(`Attribute '${code}': ${problem}`);
  }
  return parsed.config;
};

/** The settings a plugin may change on an attribute that already exists. */
const changedAttribute = async (
  tx: DatabaseAdapter,
  workspaceId: string,
  declared: PluginAttribute,
  existing: AttributeDb,
  config: Record<string, unknown>
): Promise<AttributeDb> => {
  const next: AttributeDb = {
    ...existing,
    label: declared.label,
    description: declared.description ?? '',
    config,
    localizable: declared.localizable ?? false,
    scopable: declared.scopable ?? false,
    overridable: declared.overridable ?? false,
    key_attribute: declared.key_attribute ?? false
  };
  const refuse = (problem: string): never => {
    throw new Error(`Attribute '${existing.code}': ${problem}`);
  };
  if (existing.type !== declared.type) refuse('the type of an attribute cannot change');
  const problem = await attributeConfigChangeProblem(tx, workspaceId, existing, config);
  if (problem) refuse(problem);
  if (
    (next.localizable !== existing.localizable || next.scopable !== existing.scopable) &&
    (await tx.values.attributeHasValues(workspaceId, existing.id))
  ) {
    refuse('locale and channel settings cannot change once it has values');
  }
  return next;
};

const syncAttribute = async (
  tx: DatabaseAdapter,
  workspaceId: string,
  plugin: string,
  declared: PluginAttribute,
  groups: ReadonlyMap<string, AttributeGroupDb>
) => {
  const code = `${plugin}.${declared.code}`;
  const groupIds = declared.groups.map(local => {
    const group = groups.get(local);
    if (!group) throw new Error(`Attribute '${code}' needs unknown attribute group '${local}'`);
    return group.id;
  });
  const config = await readConfig(tx, workspaceId, code, declared);
  const existing = (await tx.attributes.listAttributes(workspaceId, true)).find(
    attribute => attribute.code === code
  );
  const before = (await tx.attributes.listMemberships(workspaceId))
    .filter(membership => membership.attribute_id === existing?.id)
    .map(membership => membership.group_id);
  const now = new Date();

  if (!existing) {
    const created: AttributeDb = {
      id: randomUUID(),
      workspace_id: workspaceId,
      code,
      label: declared.label,
      labels: {},
      description: declared.description ?? '',
      type: declared.type,
      config,
      scope_kind: 'plugin',
      scope_id: plugin,
      sort_order: await tx.attributes.nextAttributeSortOrder(workspaceId),
      localizable: declared.localizable ?? false,
      scopable: declared.scopable ?? false,
      key_attribute: declared.key_attribute ?? false,
      overridable: declared.overridable ?? false,
      sources: null,
      archived: false,
      created_at: now,
      updated_at: now
    };
    await tx.attributes.createAttribute(created);
    await tx.attributes.setAttributeGroups(workspaceId, created.id, groupIds);
    await recordAudit(tx, { workspaceId }, [
      {
        kind: 'attribute',
        targetId: created.id,
        label: code,
        action: 'create',
        new: snapshot(created, { group_ids: groupIds })
      }
    ]);
    return;
  }

  if (!ownedBy(existing, plugin)) throw new Error(`Attribute '${code}' belongs to another owner`);
  const next = await changedAttribute(tx, workspaceId, declared, existing, config);
  // Admins may put a plugin's attribute in their own groups, which are kept. The plugin's include
  // those it no longer declares.
  const own = new Set(
    (await tx.attributes.listGroups(workspaceId))
      .filter(group => ownedBy(group, plugin))
      .map(group => group.id)
  );
  const after = [...before.filter(id => !own.has(id)), ...groupIds];
  const moved = !isDeepStrictEqual(new Set(before), new Set(after));
  if (!moved && isDeepStrictEqual(next, existing)) return;

  const updated = { ...next, updated_at: now };
  await tx.attributes.updateAttribute(updated);
  await markReadinessStale(tx, workspaceId);
  if (moved) {
    await tx.attributes.setAttributeGroups(workspaceId, existing.id, after);
    // A membership change can make stored values dormant or active again
    await rebuildAttributeProjections(tx, workspaceId, [existing.id]);
  }
  await recordAudit(tx, { workspaceId }, [
    {
      kind: 'attribute',
      targetId: existing.id,
      label: code,
      action: 'update',
      old: snapshot(existing, { group_ids: before }),
      new: snapshot(updated, { group_ids: after })
    }
  ]);
};

/**
 * Makes one workspace match what the plugins declare: missing groups, entity types and attributes
 * are created, and theirs follow the plugin. What a plugin no longer declares is left alone, as it
 * may hold data. Safe to run on every start.
 */
export const syncPlugins = async (
  db: DatabaseAdapter,
  plugins: readonly ServerPlugin[],
  workspaceId: string
) =>
  db.core.transaction(async tx => {
    for (const plugin of plugins) {
      const existing = new Map(
        (await tx.attributes.listGroups(workspaceId)).map(group => [group.code, group])
      );
      const groups = new Map<string, AttributeGroupDb>();
      for (const declared of plugin.attributeGroups ?? []) {
        groups.set(
          declared.code,
          await syncGroup(
            tx,
            workspaceId,
            plugin.code,
            declared,
            existing.get(`${plugin.code}.${declared.code}`)
          )
        );
      }

      // Entity types come before attributes, which may refer to them
      const registry = createEntityTypeRegistry();
      for (const entityType of plugin.entityTypes ?? []) {
        registry.register(plugin.code, entityType);
      }
      await registry.sync(tx, workspaceId);

      for (const declared of plugin.attributes ?? []) {
        await syncAttribute(tx, workspaceId, plugin.code, declared, groups);
      }
    }
  });

/** Brings every workspace up to date, when the server starts. */
export const syncAllWorkspaces = async (db: DatabaseAdapter, plugins: readonly ServerPlugin[]) => {
  if (plugins.length === 0) return;
  for (const workspace of await db.workspaces.listWorkspaces()) {
    await syncPlugins(db, plugins, workspace.id);
  }
};
