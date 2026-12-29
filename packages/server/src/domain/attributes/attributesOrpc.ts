import { markReadinessStale } from '../readiness/markStale';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import {
  type Attribute,
  type Scope,
  type AttributeGroup,
  attributesContract
} from '@hyllahq/api-types/attributesContract';
import { implement, ORPCError } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import { DatabaseError } from '../../db/databaseError';
import { type AuthenticatedEvent, auditContextOf } from '../../middleware/auth';
import {
  attributeConfigChangeProblem,
  attributeConfigProblem,
  parseAttributeConfig
} from './attributeConfig';
import { applyAttributeMigration, previewAttributeMigration } from './attributeMigration';
import { recordAudit, snapshot } from '../audit/auditService';
import { enforceAccess } from '../../utils/access';
import { createOrpcHandler } from '../../utils/orpcHandler';
import { found, orConflict, requireWorkspace } from '../../utils/orpcHelpers';
import type {
  AttributeDb,
  AttributeGroupDb,
  AttributeMembershipDb,
  ScopeDb
} from './db/attributesDatabase';
import {
  checkDemotion,
  checkPromotion,
  isLocal,
  toScope,
  toScopeDb,
  type ScopeUser
} from './scopeRules';
import { attributeUsers, groupUsers } from './scopeUsage';
import { requireStaysPrimary } from '../entities/primaryIdentifier';
import { requireStaysTitle } from '../entities/titleAttribute';
import { markQualityStale } from '../quality/markStale';
import { attributeHasOverrides, rebuildAttributeProjections } from '../values/valueService';
import { reorderAmong } from '@hyllahq/api-types/attributeOrder';
import { effectivePolicy, type PolicyGroup } from '@hyllahq/api-types/attributeOwnership';
import { allLabels, labelsToStore } from '../locales/modelLabels';
import { overlapMessage, policyGroupsByAttribute } from './attributePolicy';

type Context = { db: DatabaseAdapter; event: AuthenticatedEvent };

const base = implement(attributesContract).$context<Context>().use(enforceAccess);

/**
 * `sources` is the policy that applies, so readers need not know where it is set; the
 * attribute's own policy is `own_sources`.
 */
const toAttribute = (
  { workspace_id, scope_kind, scope_id, sources, ...attribute }: AttributeDb,
  groupIds: string[],
  groups: readonly PolicyGroup[],
  modelLanguage: string | null
): Attribute => {
  const policy = effectivePolicy(sources, groups);
  return {
    ...attribute,
    labels: allLabels(attribute, modelLanguage),
    sources: [...policy.sources],
    own_sources: sources,
    sources_from: policy.from,
    scope: toScope({ scope_kind, scope_id }),
    workspace: workspace_id,
    group_ids: groupIds,
    created_at: attribute.created_at.toISOString(),
    updated_at: attribute.updated_at.toISOString()
  } as Attribute;
};

/** The groups of each attribute, with the policy each sets. */
const policyGroupsOf = async (db: DatabaseAdapter, workspace: string) =>
  policyGroupsByAttribute(
    await db.attributes.listGroups(workspace),
    await db.attributes.listMemberships(workspace)
  );

/** The groups an attribute would belong to, with the policy each sets. */
const policyGroupsFor = async (db: DatabaseAdapter, workspace: string, groupIds: string[]) => {
  const groups = new Map((await db.attributes.listGroups(workspace)).map(g => [g.id, g]));
  return [...new Set(groupIds)].flatMap(id => {
    const group = groups.get(id);
    return group ? [{ id: group.id, code: group.code, sources: group.sources }] : [];
  });
};

/** Refuses an attribute that inherits while more than one of its groups sets a policy. */
const requireNoOverlap = (code: string, own: string[] | null, groups: PolicyGroup[]) => {
  const message = overlapMessage(code, own, groups);
  if (message) throw new ORPCError('BAD_REQUEST', { message });
};

/**
 * Rebuilds what shows the values of the attributes whose policy changed, from the policies that
 * applied before; run after the change, in its transaction.
 */
const rebuildChangedPolicies = async (
  db: DatabaseAdapter,
  workspace: string,
  before: Map<string, readonly string[]>
) => {
  const after = await policyGroupsOf(db, workspace);
  for (const attribute of await db.attributes.listAttributes(workspace, true)) {
    const previous = before.get(attribute.id);
    if (previous === undefined) continue;
    const now = effectivePolicy(attribute.sources, after.get(attribute.id) ?? []).sources;
    // Precedence decides what resolves, so what shows the attribute's values is rebuilt
    if (!isDeepStrictEqual(now, previous)) {
      await rebuildAttributeProjections(db, workspace, [attribute.id]);
    }
  }
};

/** The policy that applies to each of the attributes, before a change that may alter it. */
const policiesBefore = async (db: DatabaseAdapter, workspace: string, ids: Set<string>) => {
  const groupsOf = await policyGroupsOf(db, workspace);
  return new Map(
    (await db.attributes.listAttributes(workspace, true))
      .filter(attribute => ids.has(attribute.id))
      .map(attribute => [
        attribute.id,
        effectivePolicy(attribute.sources, groupsOf.get(attribute.id) ?? []).sources
      ])
  );
};

const toGroup = (
  { workspace_id, scope_kind, scope_id, ...group }: AttributeGroupDb,
  modelLanguage: string | null
): AttributeGroup => ({
  ...group,
  labels: allLabels(group, modelLanguage),
  scope: toScope({ scope_kind, scope_id }),
  workspace: workspace_id,
  created_at: group.created_at.toISOString(),
  updated_at: group.updated_at.toISOString()
});

/**
 * A new item may only be scoped to something that exists. Plugin scope is set by plugins, not by
 * the API.
 */
const requireScope = async (db: DatabaseAdapter, workspace: string, scope: Scope) => {
  if (scope.kind === 'plugin') {
    throw new ORPCError('BAD_REQUEST', {
      message: 'Plugin scope is set by the plugin'
    });
  }
  if (scope.kind === 'entity_type' && !(await db.entities.getEntityType(workspace, scope.id))) {
    throw new ORPCError('BAD_REQUEST', { message: 'Entity type not found' });
  }
  if (scope.kind === 'family' && !(await db.entities.getFamily(workspace, scope.id))) {
    throw new ORPCError('BAD_REQUEST', { message: 'Family not found' });
  }
};

/** The entity type that owns the family a scope points at, for the promote and demote rules. */
const familyTypeOf = async (db: DatabaseAdapter, workspace: string, scope: Scope) =>
  scope.kind === 'family'
    ? ((await db.entities.getFamily(workspace, scope.id))?.entity_type_id ?? null)
    : null;

const matchesQuery = (q: string | undefined, ...texts: string[]) => {
  const needle = q?.trim().toLowerCase();
  return !needle || texts.some(text => text.toLowerCase().includes(needle));
};

const requireGroups = async (db: DatabaseAdapter, workspace: string, ids: string[]) => {
  const known = new Set((await db.attributes.listGroups(workspace)).map(group => group.id));
  if (ids.some(id => !known.has(id))) {
    throw new ORPCError('BAD_REQUEST', {
      message: 'Attribute group not found'
    });
  }
};

const groupIdsByAttribute = (memberships: AttributeMembershipDb[]) => {
  const map = new Map<string, string[]>();
  for (const { attribute_id, group_id } of memberships) {
    map.set(attribute_id, [...(map.get(attribute_id) ?? []), group_id]);
  }
  return map;
};

const groupIdsOf = async (db: DatabaseAdapter, workspace: string, attributeId: string) =>
  groupIdsByAttribute(await db.attributes.listMemberships(workspace)).get(attributeId) ?? [];

/** The attributes in a group, archived ones included. */
const membersOf = async (db: DatabaseAdapter, workspace: string, groupId: string) => {
  const ids = new Set(
    (await db.attributes.listMemberships(workspace))
      .filter(membership => membership.group_id === groupId)
      .map(membership => membership.attribute_id)
  );
  return (await db.attributes.listAttributes(workspace, true)).filter(a => ids.has(a.id));
};

/** The settings as the type reads them, referring only to things that exist. */
const requireConfig = async (
  db: DatabaseAdapter,
  workspace: string,
  type: string,
  config: unknown
) => {
  const parsed = parseAttributeConfig(type, config);
  if ('problem' in parsed) throw new ORPCError('BAD_REQUEST', { message: parsed.problem });
  const message = await attributeConfigProblem(db, workspace, type, parsed.config);
  if (message) throw new ORPCError('BAD_REQUEST', { message });
  return parsed.config;
};

/** What a plugin added is changed by the plugin only. */
const requireNotFromPlugin = (item: ScopeDb) => {
  if (item.scope_kind === 'plugin') {
    throw new ORPCError('BAD_REQUEST', { message: 'Only the plugin can change this' });
  }
};

/** Which groups hold what a plugin put in them; only the plugin adds to or takes from them. */
const requireSamePluginGroups = async (
  db: DatabaseAdapter,
  workspace: string,
  before: string[],
  after: string[]
) => {
  const fromPlugins = new Set(
    (await db.attributes.listGroups(workspace))
      .filter(group => group.scope_kind === 'plugin')
      .map(group => group.id)
  );
  const pluginIds = (ids: string[]) => new Set(ids.filter(id => fromPlugins.has(id)));
  if (!isDeepStrictEqual(pluginIds(before), pluginIds(after))) {
    throw new ORPCError('BAD_REQUEST', {
      message: 'Only the plugin can change which attributes its groups hold'
    });
  }
};

const changeAttributeScope = async (
  db: DatabaseAdapter,
  workspace: string,
  actor: string,
  current: AttributeDb,
  to: Scope
) => {
  const now = new Date();
  const changed = { ...current, ...toScopeDb(to), updated_at: now };
  return db.core.transaction(async tx => {
    // Locked, so that no entity type starts to use it meanwhile
    await tx.attributes.getAttributeForUpdate(workspace, current.id);
    await requireStaysPrimary(tx, workspace, current, changed);
    await requireStaysTitle(tx, workspace, current, changed);
    await tx.attributes.setAttributeScope(workspace, current.id, toScopeDb(to), now);
    const groupIds = await groupIdsOf(tx, workspace, current.id);
    const groups = (await policyGroupsOf(tx, workspace)).get(current.id) ?? [];
    await recordAudit(tx, { workspaceId: workspace, actor }, [
      {
        kind: 'attribute',
        targetId: current.id,
        label: current.code,
        action: 'update',
        old: snapshot(current),
        new: snapshot(changed)
      }
    ]);
    return toAttribute(changed, groupIds, groups, await tx.locales.getModelLanguage(workspace));
  });
};

const changeGroupScope = async (
  db: DatabaseAdapter,
  workspace: string,
  actor: string,
  current: AttributeGroupDb,
  to: Scope
) => {
  const now = new Date();
  const changed = { ...current, ...toScopeDb(to), updated_at: now };
  return db.core.transaction(async tx => {
    await tx.attributes.setGroupScope(workspace, current.id, toScopeDb(to), now);
    await recordAudit(tx, { workspaceId: workspace, actor }, [
      {
        kind: 'attribute_group',
        targetId: current.id,
        label: current.code,
        action: 'update',
        old: snapshot(current),
        new: snapshot(changed)
      }
    ]);
    return toGroup(changed, await tx.locales.getModelLanguage(workspace));
  });
};

const auditContext = (context: Context, workspaceId: string) =>
  auditContextOf(context.event, workspaceId);

const attributes = base.attributes;
const groups = base.attributeGroups;

const router = base.router({
  attributes: {
    list: attributes.list.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      const list = await context.db.attributes.listAttributes(
        input.workspace,
        input.include_archived === 'true'
      );
      const groupIds = groupIdsByAttribute(
        await context.db.attributes.listMemberships(input.workspace)
      );
      const groupsOf = await policyGroupsOf(context.db, input.workspace);
      const modelLanguage = await context.db.locales.getModelLanguage(input.workspace);
      // Local items are hidden from global views, but a search finds them too
      const showLocal = input.include_local === 'true' || !!input.q?.trim();
      return list
        .filter(a => showLocal || !isLocal(toScope(a)))
        .filter(a => matchesQuery(input.q, a.code, a.label, ...Object.values(a.labels)))
        .map(attribute =>
          toAttribute(
            attribute,
            groupIds.get(attribute.id) ?? [],
            groupsOf.get(attribute.id) ?? [],
            modelLanguage
          )
        );
    }),

    get: attributes.get.handler(async ({ input, context }) =>
      toAttribute(
        found(
          await context.db.attributes.getAttribute(input.workspace, input.id),
          'Attribute not found'
        ),
        await groupIdsOf(context.db, input.workspace, input.id),
        (await policyGroupsOf(context.db, input.workspace)).get(input.id) ?? [],
        await context.db.locales.getModelLanguage(input.workspace)
      )
    ),

    create: attributes.create.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      await requireGroups(context.db, input.workspace, input.group_ids);
      await requireScope(context.db, input.workspace, input.scope);
      const config = await requireConfig(context.db, input.workspace, input.type, input.config);
      await requireSamePluginGroups(context.db, input.workspace, [], input.group_ids);
      const groups = await policyGroupsFor(context.db, input.workspace, input.group_ids);
      requireNoOverlap(input.code, input.sources, groups);
      const labels = await labelsToStore(context.db, input.workspace, input.label, input.labels);
      const now = new Date();

      const attribute = await orConflict(
        context.db.core.transaction(async tx => {
          const created: AttributeDb = {
            id: randomUUID(),
            workspace_id: input.workspace,
            code: input.code,
            label: input.label,
            labels: labels ?? {},
            description: input.description,
            type: input.type,
            config,
            ...toScopeDb(input.scope),
            sort_order:
              input.sort_order ?? (await tx.attributes.nextAttributeSortOrder(input.workspace)),
            localizable: input.localizable,
            scopable: input.scopable,
            key_attribute: input.key_attribute,
            overridable: input.overridable,
            sources: input.sources,
            archived: false,
            created_at: now,
            updated_at: now
          };
          await tx.attributes.createAttribute(created);
          await tx.attributes.setAttributeGroups(input.workspace, created.id, input.group_ids);
          await recordAudit(tx, auditContext(context, input.workspace), [
            {
              kind: 'attribute',
              targetId: created.id,
              label: created.code,
              action: 'create',
              new: snapshot(created, {
                group_ids: [...new Set(input.group_ids)]
              })
            }
          ]);
          return created;
        }),
        'Attribute'
      );
      return toAttribute(
        attribute,
        [...new Set(input.group_ids)],
        groups,
        await context.db.locales.getModelLanguage(input.workspace)
      );
    }),

    update: attributes.update.handler(({ input, context }) =>
      context.db.core.transaction(async tx => {
        const current = found(
          await tx.attributes.getAttributeForUpdate(input.workspace, input.id),
          'Attribute not found'
        );

        // Its own groups are the only thing an admin decides about a plugin's attribute
        const { workspace: _workspace, id: _id, group_ids: _groups, ...changes } = input;
        if (Object.values(changes).some(value => value !== undefined)) {
          requireNotFromPlugin(current);
        }

        let config = current.config;
        if (input.config !== undefined) {
          const parsed = parseAttributeConfig(current.type, input.config);
          if ('problem' in parsed) {
            throw new ORPCError('BAD_REQUEST', { message: parsed.problem });
          }
          config = parsed.config;
          const message = await attributeConfigChangeProblem(tx, input.workspace, current, config);
          if (message) throw new ORPCError('BAD_REQUEST', { message });
        }
        if (input.group_ids !== undefined) {
          await requireGroups(tx, input.workspace, input.group_ids);
        }

        const localizable = input.localizable ?? current.localizable;
        const scopable = input.scopable ?? current.scopable;
        let beforeUpdate = current;
        if (input.migration !== undefined) {
          const report = await applyAttributeMigration(
            tx,
            input.workspace,
            current,
            { localizable, scopable },
            { discardIncompatible: input.migration.discard_incompatible },
            context.event.context.user.id
          );
          if (!report.applied) {
            throw new ORPCError('CONFLICT', {
              message:
                report.problems.find(problem => problem.kind === 'blocked')?.message ??
                'The migration would remove stored values. Review and confirm their removal.'
            });
          }
          beforeUpdate = found(
            await tx.attributes.getAttribute(input.workspace, input.id),
            'Attribute not found'
          );
        } else if (
          (localizable !== current.localizable || scopable !== current.scopable) &&
          (await tx.values.attributeHasValues(input.workspace, current.id))
        ) {
          throw new ORPCError('BAD_REQUEST', {
            message:
              'Locale and channel settings cannot change once the attribute has values; preview and apply a migration instead'
          });
        }

        const overridable = input.overridable ?? current.overridable;
        if (
          current.overridable &&
          !overridable &&
          (await attributeHasOverrides(tx, input.workspace, current.id))
        ) {
          throw new ORPCError('BAD_REQUEST', {
            message: 'Overriding cannot be turned off while variants hold their own values'
          });
        }

        // Null inherits, so an explicit null is a change and only a missing field keeps the policy
        const sources = input.sources === undefined ? current.sources : input.sources;
        const before = await groupIdsOf(tx, input.workspace, input.id);
        if (input.group_ids !== undefined) {
          await requireSamePluginGroups(tx, input.workspace, before, input.group_ids);
        }
        const nextGroups = await policyGroupsFor(tx, input.workspace, input.group_ids ?? before);
        requireNoOverlap(current.code, sources, nextGroups);

        const label = input.label ?? current.label;
        const updated: AttributeDb = {
          ...beforeUpdate,
          overridable,
          sources,
          label,
          labels: (await labelsToStore(tx, input.workspace, label, input.labels)) ?? current.labels,
          description: input.description ?? current.description,
          config,
          localizable,
          scopable,
          key_attribute: input.key_attribute ?? current.key_attribute,
          sort_order: input.sort_order ?? current.sort_order,
          archived: input.archived ?? current.archived,
          updated_at: new Date()
        };
        await requireStaysPrimary(tx, input.workspace, current, updated);
        await requireStaysTitle(tx, input.workspace, current, updated);
        const policies = await policiesBefore(tx, input.workspace, new Set([current.id]));
        await tx.attributes.updateAttribute(updated);
        if (input.group_ids !== undefined) {
          await tx.attributes.setAttributeGroups(input.workspace, input.id, input.group_ids);
        }
        const after = await groupIdsOf(tx, input.workspace, input.id);
        if (!isDeepStrictEqual(new Set(before), new Set(after))) {
          // A membership change can make stored values dormant or active again.
          await rebuildAttributeProjections(tx, input.workspace, [input.id]);
        } else {
          await rebuildChangedPolicies(tx, input.workspace, policies);
        }
        // Rules and settings decide what quality criteria find, without any value changing
        await markQualityStale(tx, input.workspace);
        await markReadinessStale(tx, input.workspace);
        await recordAudit(tx, auditContext(context, input.workspace), [
          {
            kind: 'attribute',
            targetId: current.id,
            label: current.code,
            action: 'update',
            old: snapshot(beforeUpdate, { group_ids: before }),
            new: snapshot(updated, { group_ids: after })
          }
        ]);
        return toAttribute(
          updated,
          after,
          nextGroups,
          await tx.locales.getModelLanguage(input.workspace)
        );
      })
    ),

    previewMigration: attributes.previewMigration.handler(async ({ input, context }) => {
      const current = found(
        await context.db.attributes.getAttribute(input.workspace, input.id),
        'Attribute not found'
      );
      return previewAttributeMigration(context.db, input.workspace, current, input);
    }),

    applyMigration: attributes.applyMigration.handler(({ input, context }) =>
      context.db.core.transaction(async tx => {
        const current = found(
          await tx.attributes.getAttributeForUpdate(input.workspace, input.id),
          'Attribute not found'
        );
        requireNotFromPlugin(current);
        const type = input.type ?? current.type;
        if (type !== current.type && input.config !== undefined) {
          await requireConfig(tx, input.workspace, type, input.config);
        }
        return applyAttributeMigration(
          tx,
          input.workspace,
          current,
          input,
          { discardIncompatible: input.discard_incompatible },
          context.event.context.user.id
        );
      })
    ),

    promote: attributes.promote.handler(async ({ input, context }) => {
      const current = found(
        await context.db.attributes.getAttribute(input.workspace, input.id),
        'Attribute not found'
      );
      requireNotFromPlugin(current);
      const from = toScope(current);
      await requireScope(context.db, input.workspace, input.to);
      const problem = checkPromotion(
        from,
        input.to,
        await familyTypeOf(context.db, input.workspace, from)
      );
      if (problem) throw new ORPCError('BAD_REQUEST', { message: problem });
      return await changeAttributeScope(
        context.db,
        input.workspace,
        context.event.context.user.id,
        current,
        input.to
      );
    }),

    demote: attributes.demote.handler(async ({ input, context }) => {
      const current = found(
        await context.db.attributes.getAttribute(input.workspace, input.id),
        'Attribute not found'
      );
      requireNotFromPlugin(current);
      await requireScope(context.db, input.workspace, input.to);
      const problem = checkDemotion(
        toScope(current),
        input.to,
        await attributeUsers(context.db, input.workspace, current.id),
        await familyTypeOf(context.db, input.workspace, input.to)
      );
      if (problem) throw new ORPCError('BAD_REQUEST', { message: problem });
      return await changeAttributeScope(
        context.db,
        input.workspace,
        context.event.context.user.id,
        current,
        input.to
      );
    })
  },

  attributeGroups: {
    list: groups.list.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      const showLocal = input.include_local === 'true' || !!input.q?.trim();
      const modelLanguage = await context.db.locales.getModelLanguage(input.workspace);
      return (await context.db.attributes.listGroups(input.workspace))
        .filter(g => showLocal || !isLocal(toScope(g)))
        .filter(g => matchesQuery(input.q, g.code, g.label, ...Object.values(g.labels)))
        .map(group => toGroup(group, modelLanguage));
    }),

    create: groups.create.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      await requireScope(context.db, input.workspace, input.scope);
      const labels = await labelsToStore(context.db, input.workspace, input.label, input.labels);
      const now = new Date();
      const group = await orConflict(
        context.db.core.transaction(async tx => {
          const created: AttributeGroupDb = {
            id: randomUUID(),
            workspace_id: input.workspace,
            code: input.code,
            label: input.label,
            labels: labels ?? {},
            ...toScopeDb(input.scope),
            sort_order:
              input.sort_order ?? (await tx.attributes.nextGroupSortOrder(input.workspace)),
            sources: input.sources,
            created_at: now,
            updated_at: now
          };
          await tx.attributes.createGroup(created);
          await recordAudit(tx, auditContext(context, input.workspace), [
            {
              kind: 'attribute_group',
              targetId: created.id,
              label: created.code,
              action: 'create',
              new: snapshot(created)
            }
          ]);
          return created;
        }),
        'Group'
      );
      return toGroup(group, await context.db.locales.getModelLanguage(input.workspace));
    }),

    update: groups.update.handler(async ({ input, context }) => {
      const current = found(
        await context.db.attributes.getGroup(input.workspace, input.id),
        'Group not found'
      );
      requireNotFromPlugin(current);
      const label = input.label ?? current.label;
      const updated: AttributeGroupDb = {
        ...current,
        label,
        labels:
          (await labelsToStore(context.db, input.workspace, label, input.labels)) ?? current.labels,
        sort_order: input.sort_order ?? current.sort_order,
        sources: input.sources === undefined ? current.sources : input.sources,
        updated_at: new Date()
      };
      const members = await membersOf(context.db, input.workspace, current.id);
      if (updated.sources !== null) {
        const groupsOf = await policyGroupsOf(context.db, input.workspace);
        for (const member of members) {
          const groups = (groupsOf.get(member.id) ?? []).map(group =>
            group.id === current.id ? { ...group, sources: updated.sources } : group
          );
          requireNoOverlap(member.code, member.sources, groups);
        }
      }
      await context.db.core.transaction(async tx => {
        const policies = await policiesBefore(
          tx,
          input.workspace,
          new Set(members.map(member => member.id))
        );
        await tx.attributes.updateGroup(updated);
        await rebuildChangedPolicies(tx, input.workspace, policies);
        await recordAudit(tx, auditContext(context, input.workspace), [
          {
            kind: 'attribute_group',
            targetId: current.id,
            label: current.code,
            action: 'update',
            old: snapshot(current),
            new: snapshot(updated)
          }
        ]);
      });
      return toGroup(updated, await context.db.locales.getModelLanguage(input.workspace));
    }),

    reorderAttributes: groups.reorderAttributes.handler(({ input, context }) =>
      context.db.core.transaction(async tx => {
        const group = found(
          await tx.attributes.getGroup(input.workspace, input.id),
          'Group not found'
        );
        requireNotFromPlugin(group);
        // Locked in the same order by everyone, so that two reorders cannot block each other
        for (const id of (await membersOf(tx, input.workspace, group.id)).map(a => a.id).sort()) {
          await tx.attributes.getAttributeForUpdate(input.workspace, id);
        }
        const memberIds = (await membersOf(tx, input.workspace, group.id)).map(a => a.id);
        if (!isDeepStrictEqual([...input.attribute_ids].sort(), memberIds.sort())) {
          throw new ORPCError('CONFLICT', {
            message: 'The order must list every attribute of the group once; reload and try again'
          });
        }
        const all = await tx.attributes.listAttributes(input.workspace, true);
        const before = new Map(all.map(attribute => [attribute.id, attribute]));
        const now = new Date();
        const changes = reorderAmong(all, input.attribute_ids).flatMap(attribute => {
          const old = before.get(attribute.id);
          return old && old.sort_order !== attribute.sort_order
            ? [{ old, updated: { ...attribute, updated_at: now } }]
            : [];
        });
        for (const { updated } of changes) {
          await tx.attributes.setAttributeSortOrder(
            input.workspace,
            updated.id,
            updated.sort_order,
            now
          );
        }
        await recordAudit(
          tx,
          auditContext(context, input.workspace),
          changes.map(({ old, updated }) => ({
            kind: 'attribute' as const,
            targetId: updated.id,
            label: updated.code,
            action: 'update' as const,
            old: snapshot(old),
            new: snapshot(updated)
          }))
        );
        return { ok: true };
      })
    ),

    promote: groups.promote.handler(async ({ input, context }) => {
      const current = found(
        await context.db.attributes.getGroup(input.workspace, input.id),
        'Group not found'
      );
      requireNotFromPlugin(current);
      const from = toScope(current);
      await requireScope(context.db, input.workspace, input.to);
      const problem = checkPromotion(
        from,
        input.to,
        await familyTypeOf(context.db, input.workspace, from)
      );
      if (problem) throw new ORPCError('BAD_REQUEST', { message: problem });
      return await changeGroupScope(
        context.db,
        input.workspace,
        context.event.context.user.id,
        current,
        input.to
      );
    }),

    demote: groups.demote.handler(async ({ input, context }) => {
      const current = found(
        await context.db.attributes.getGroup(input.workspace, input.id),
        'Group not found'
      );
      requireNotFromPlugin(current);
      await requireScope(context.db, input.workspace, input.to);
      const users: ScopeUser[] = await groupUsers(context.db, input.workspace, current.id);
      const problem = checkDemotion(
        toScope(current),
        input.to,
        users,
        await familyTypeOf(context.db, input.workspace, input.to)
      );
      if (problem) throw new ORPCError('BAD_REQUEST', { message: problem });
      return await changeGroupScope(
        context.db,
        input.workspace,
        context.event.context.user.id,
        current,
        input.to
      );
    }),

    delete: groups.delete.handler(async ({ input, context }) => {
      // A group a member's access is limited to cannot go; their access would silently widen
      const granted = (await context.db.workspaces.listMemberGrants(input.workspace)).some(grant =>
        grant.attribute_groups.includes(input.id)
      );
      if (granted) {
        throw new ORPCError('CONFLICT', {
          message: 'The group limits the access of some members'
        });
      }
      const deleted = await context.db.core
        .transaction(async tx => {
          const current = await tx.attributes.getGroup(input.workspace, input.id);
          if (current) requireNotFromPlugin(current);
          const members = await membersOf(tx, input.workspace, input.id);
          const policies = await policiesBefore(
            tx,
            input.workspace,
            new Set(members.map(member => member.id))
          );
          const removed = await tx.attributes.deleteGroup(input.workspace, input.id);
          // Members that inherited the group's policy fall back to the default
          if (removed) await rebuildChangedPolicies(tx, input.workspace, policies);
          if (removed && current) {
            await recordAudit(tx, auditContext(context, input.workspace), [
              {
                kind: 'attribute_group',
                targetId: current.id,
                label: current.code,
                action: 'delete',
                old: snapshot(current)
              }
            ]);
          }
          return removed;
        })
        .catch(error => {
          if (error instanceof DatabaseError && error.code === 'foreign') {
            throw new ORPCError('CONFLICT', {
              message: 'The group is used by an entity type or family'
            });
          }
          throw error;
        });
      if (!deleted) throw new ORPCError('NOT_FOUND', { message: 'Group not found' });
      return { ok: true };
    })
  }
});

/** For importing a model, which makes the same changes as these procedures. */
export { router as attributesRouter };

export const createAttributesHandler = (db: DatabaseAdapter) =>
  createOrpcHandler(router, event => ({
    db,
    event: event as AuthenticatedEvent
  }));
