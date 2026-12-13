import { assetLinksContract } from '@hyllahq/api-types/assetLinksContract';
import { implement, ORPCError } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import { DatabaseError } from '../../db/databaseError';
import type { AuthenticatedEvent } from '../../middleware/auth';
import { enforceAccess } from '../../utils/access';
import { createOrpcHandler } from '../../utils/orpcHandler';
import { found, orConflict, requireWorkspace } from '../../utils/orpcHelpers';
import {
  refreshAllCompleteness,
  refreshCompletenessBelow
} from '../completeness/completenessService';
import { openChangeSet } from '../history/historyService';
import { entityChain } from '../values/valueService';
import { entityDepth, readTitles } from '../variants/variantTree';
import { valueReachesOf, viewableLocales, visibleTo } from '../workspace/recordAccess';
import { recordHiddenChange, recordLinkChange } from './assetLinkHistory';
import {
  LinkConflict,
  linkAsset,
  listEntityAssets,
  moveLink,
  removeLink,
  setAlt,
  type LinkContext
} from './assetLinkService';
import type { AssetLinkDb, AssetRoleDb } from './db/assetLinksDatabase';
import type { AssetKind } from './db/assetsDatabase';

type Context = { db: DatabaseAdapter; event: AuthenticatedEvent };

const base = implement(assetLinksContract).$context<Context>().use(enforceAccess);

const badRequest = (message: string) => new ORPCError('BAD_REQUEST', { message });

const toRole = ({ workspace_id, created_at, ...role }: AssetRoleDb) => ({
  ...role,
  workspace: workspace_id,
  created_at: created_at.toISOString()
});

const toLink = (link: AssetLinkDb) => ({
  id: link.id,
  entity_id: link.entity_id,
  asset_id: link.asset_id,
  role: link.role_code,
  sort_order: link.sort_order,
  created_at: link.created_at.toISOString()
});

/** A role must be one that exists, and a role that demotes to another must fit its assets in it. */
const validateRole = async (
  db: DatabaseAdapter,
  workspace: string,
  role: Pick<AssetRoleDb, 'code' | 'kinds' | 'single' | 'demote_to'>
) => {
  if (role.demote_to === null) return;
  if (role.demote_to === role.code) throw badRequest('A role cannot demote to itself');
  if (!role.single) throw badRequest('Only a role with one link per level can demote');
  const target = await db.assetLinks.getRole(workspace, role.demote_to);
  if (target === null) throw badRequest(`Role '${role.demote_to}' not found`);
  if (target.single) throw badRequest('A role cannot demote to one with one link per level');
  if (!role.kinds.every(kind => target.kinds.includes(kind))) {
    throw badRequest(`Role '${target.code}' does not take every kind this role takes`);
  }
};

const conflict = (message: string) => new ORPCError('CONFLICT', { message });

/**
 * A changed role must still fit what depends on it: the links in it, and the roles that demote to
 * it. Only what the change takes away is checked, so that other changes are never held back.
 */
const validateRoleChange = async (
  db: DatabaseAdapter,
  workspace: string,
  before: AssetRoleDb,
  after: AssetRoleDb
) => {
  const removed = before.kinds.filter(kind => !after.kinds.includes(kind));
  const becomesSingle = after.single && !before.single;
  if (removed.length === 0 && !becomesSingle) return;

  const incoming = (await db.assetLinks.listRoles(workspace)).filter(
    role => role.demote_to === after.code
  );
  const demoting = incoming[0];
  if (becomesSingle && demoting !== undefined) {
    throw badRequest(
      `Role '${demoting.code}' demotes to this role, which then cannot have one link per level`
    );
  }
  const needing = incoming.find(role => role.kinds.some(kind => removed.includes(kind)));
  if (needing !== undefined) {
    throw badRequest(
      `Role '${needing.code}' demotes to this role, which must take every kind it takes`
    );
  }
  const linked = (await db.assetLinks.listKindsInRole(workspace, after.code)).find(kind =>
    removed.includes(kind)
  );
  if (linked !== undefined) {
    throw conflict(`The role has links to a ${linked}. Unlink or move them first`);
  }
  if (becomesSingle && (await db.assetLinks.hasCrowdedLevel(workspace, after.code))) {
    throw conflict('A record has more than one link in the role. Unlink or move them first');
  }
};

const requireKind = (role: AssetRoleDb, kind: AssetKind) => {
  if (!role.kinds.includes(kind)) {
    throw badRequest(`The role '${role.code}' does not take a ${kind}`);
  }
};

const requireRole = async (db: DatabaseAdapter, workspace: string, code: string) => {
  await requireWorkspace(db, workspace);
  return found(await db.assetLinks.getRole(workspace, code), 'Asset role not found');
};

/** A link on the record: one of another record, or one that is not there, is not found. */
const requireOwnLink = async (db: DatabaseAdapter, workspace: string, id: string, link: string) => {
  const found_ = await db.assetLinks.getLink(workspace, link);
  if (found_ === null || found_.entity_id !== id) {
    throw new ORPCError('NOT_FOUND', { message: 'Asset link not found' });
  }
  return found_;
};

const requireEntity = async (db: DatabaseAdapter, workspace: string, id: string) => {
  await requireWorkspace(db, workspace);
  return found(await db.entities.getEntity(workspace, id), 'Entity not found');
};

const router = base.router({
  assetRoles: {
    list: base.assetRoles.list.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      return (await context.db.assetLinks.listRoles(input.workspace)).map(toRole);
    }),

    create: base.assetRoles.create.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      const kinds = [...new Set(input.kinds)];
      return writing(context, input.workspace, async tx => {
        await validateRole(tx, input.workspace, { ...input, kinds });
        const role: AssetRoleDb = {
          workspace_id: input.workspace,
          code: input.code,
          label: input.label,
          kinds,
          single: input.single,
          demote_to: input.demote_to,
          alt_required: input.alt_required,
          sort_order: (await tx.assetLinks.listRoles(input.workspace)).length,
          created_at: new Date()
        };
        await orConflict(tx.assetLinks.createRole(role), 'Asset role');
        return toRole(role);
      });
    }),

    update: base.assetRoles.update.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      return writing(context, input.workspace, async tx => {
        const existing = await requireRole(tx, input.workspace, input.role);
        const updated: AssetRoleDb = {
          ...existing,
          label: input.label ?? existing.label,
          kinds: input.kinds === undefined ? existing.kinds : [...new Set(input.kinds)],
          single: input.single ?? existing.single,
          alt_required: input.alt_required ?? existing.alt_required,
          demote_to: input.demote_to === undefined ? existing.demote_to : input.demote_to,
          sort_order: input.sort_order ?? existing.sort_order
        };
        if (!updated.single) updated.demote_to = null;
        await validateRole(tx, input.workspace, updated);
        await validateRoleChange(tx, input.workspace, existing, updated);
        await tx.assetLinks.updateRole(updated);
        // Which inherited links are effective depends on `single`
        if (updated.single !== existing.single || updated.alt_required !== existing.alt_required) {
          await refreshAllCompleteness(tx, input.workspace);
        }
        return toRole(updated);
      });
    }),

    delete: base.assetRoles.delete.handler(async ({ input, context }) => {
      await requireRole(context.db, input.workspace, input.role);
      try {
        await context.db.assetLinks.deleteRole(input.workspace, input.role);
      } catch (error) {
        if (error instanceof DatabaseError && error.code === 'foreign') {
          throw new ORPCError('CONFLICT', {
            message: 'The role still has links'
          });
        }
        throw error;
      }
      return { ok: true };
    })
  },

  entityAssets: {
    list: base.entityAssets.list.handler(async ({ input, context }) => {
      const { workspace, id } = input;
      const { db, event } = context;
      await requireEntity(db, workspace, id);
      const locales = await viewableLocales(db, event.context.access!, workspace, id);
      return listEntityAssets(db, workspace, id, locales);
    }),

    link: base.entityAssets.link.handler(async ({ input, context }) => {
      await requireEntity(context.db, input.workspace, input.id);
      return writing(
        context,
        input.workspace,
        async (tx, link) => {
          // Read under the write lock, so that the role and the file cannot change meanwhile
          const role = found(
            await tx.assetLinks.getRole(input.workspace, input.role),
            'Asset role not found'
          );
          const asset = found(
            await tx.assets.getAsset(input.workspace, input.asset_id),
            'Asset not found'
          );
          requireKind(role, asset.kind);
          return toLink(await linkAsset(tx, link, input.id, asset.id, role));
        },
        input.id
      );
    }),

    update: base.entityAssets.update.handler(async ({ input, context }) => {
      await requireEntity(context.db, input.workspace, input.id);
      return writing(
        context,
        input.workspace,
        async (tx, link) => {
          const existing = await requireOwnLink(tx, input.workspace, input.id, input.link);
          const role = found(
            await tx.assetLinks.getRole(input.workspace, input.role),
            'Asset role not found'
          );
          if (role.code === existing.role_code) return toLink(existing);
          const asset = found(
            await tx.assets.getAsset(input.workspace, existing.asset_id),
            'Asset not found'
          );
          requireKind(role, asset.kind);
          return toLink(await moveLink(tx, link, existing, role));
        },
        input.id
      );
    }),

    setAlt: base.entityAssets.setAlt.handler(async ({ input, context }) => {
      await requireEntity(context.db, input.workspace, input.id);
      const existing = await requireOwnLink(context.db, input.workspace, input.id, input.link);
      const asset = found(
        await context.db.assets.getAsset(input.workspace, existing.asset_id),
        'Asset not found'
      );
      if (asset.kind !== 'image') throw badRequest('Only an image has alt text');
      found(await context.db.locales.getLocale(input.workspace, input.locale), 'Locale not found');
      await writing(
        context,
        input.workspace,
        (tx, link) => setAlt(tx, link, existing, input.locale, input.text),
        input.id
      );
      return { ok: true };
    }),

    unlink: base.entityAssets.unlink.handler(async ({ input, context }) => {
      await requireEntity(context.db, input.workspace, input.id);
      const existing = await requireOwnLink(context.db, input.workspace, input.id, input.link);
      await writing(
        context,
        input.workspace,
        (tx, link) => removeLink(tx, link, existing),
        input.id
      );
      return { ok: true };
    }),

    reorder: base.entityAssets.reorder.handler(async ({ input, context }) => {
      await requireEntity(context.db, input.workspace, input.id);
      await requireRole(context.db, input.workspace, input.role);
      const own = (await context.db.assetLinks.listLinks(input.workspace, [input.id])).filter(
        link => link.role_code === input.role
      );
      const ordered = new Set(input.links);
      if (
        ordered.size !== input.links.length ||
        ordered.size !== own.length ||
        !own.every(link => ordered.has(link.id))
      ) {
        throw badRequest('Name every link the record has in the role, once each');
      }
      const byId = new Map(own.map(link => [link.id, link]));
      await writing(context, input.workspace, async (tx, link) => {
        for (const [index, id] of input.links.entries()) {
          const before = byId.get(id)!;
          if (before.sort_order === index) continue;
          const after = { ...before, sort_order: index };
          await tx.assetLinks.updateLink(after);
          await recordLinkChange(tx, link, before, after);
        }
      });
      return { ok: true };
    }),

    hide: base.entityAssets.hide.handler(async ({ input, context }) => {
      await requireEntity(context.db, input.workspace, input.id);
      const link = found(
        await context.db.assetLinks.getLink(input.workspace, input.link),
        'Asset link not found'
      );
      const chain = await entityChain(context.db, input.workspace, input.id);
      if (link.entity_id === input.id || !chain.includes(link.entity_id)) {
        throw badRequest('Only a link of a record above can be hidden; unlink your own');
      }
      const hidden = await context.db.assetLinks.listHidden(input.workspace, [input.id]);
      if (hidden.some(entry => entry.link_id === link.id)) return { ok: true };
      await writing(
        context,
        input.workspace,
        async (tx, changes) => {
          await tx.assetLinks.hide(input.workspace, input.id, link.id, new Date());
          await recordHiddenChange(tx, changes, input.id, link, true);
        },
        input.id
      );
      return { ok: true };
    }),

    show: base.entityAssets.show.handler(async ({ input, context }) => {
      await requireEntity(context.db, input.workspace, input.id);
      const link = found(
        await context.db.assetLinks.getLink(input.workspace, input.link),
        'Asset link not found'
      );
      await writing(
        context,
        input.workspace,
        async (tx, changes) => {
          if (await tx.assetLinks.show(input.workspace, input.id, link.id)) {
            await recordHiddenChange(tx, changes, input.id, link, false);
          }
        },
        input.id
      );
      return { ok: true };
    })
  },

  assetUsage: {
    list: base.assetUsage.list.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      found(await context.db.assets.getAsset(input.workspace, input.id), 'Asset not found');
      const links = await context.db.assetLinks.listLinksOfAsset(input.workspace, input.id);
      const { access } = context.event.context;
      const loaded = await Promise.all(
        [...new Set(links.map(link => link.entity_id))].map(id =>
          context.db.entities.getEntity(input.workspace, id)
        )
      );
      const visibleEntities = await visibleTo(
        context.db,
        access!,
        loaded.flatMap(entity => (entity ? [entity] : []))
      );
      const seen = new Set(visibleEntities.map(entity => entity.id));
      const typeOf = new Map(visibleEntities.map(entity => [entity.id, entity.entity_type_id]));
      const visible = links.filter(link => seen.has(link.entity_id));
      const titles = await readTitles(
        context.db,
        input.workspace,
        [...seen],
        await valueReachesOf(context.db, access!, input.workspace, [...seen])
      );
      const items = [];
      for (const link of visible) {
        items.push({
          link_id: link.id,
          entity_id: link.entity_id,
          entity_type_id: typeOf.get(link.entity_id)!,
          title: titles.get(link.entity_id) ?? link.entity_id,
          level: await entityDepth(context.db, input.workspace, link.entity_id),
          role: link.role_code
        });
      }
      return { items, restricted: links.length - visible.length };
    })
  }
});

/** Runs changes under one change set, so that a request is one version of each record it changes. */
const writing = <T>(
  context: Context,
  workspaceId: string,
  change: (tx: DatabaseAdapter, link: LinkContext) => Promise<T>,
  /** The record whose assets change, which it and the records below it are rescored for. */
  entityId?: string
) =>
  context.db.core
    .transaction(async tx => {
      const changeSet = await openChangeSet(tx, {
        workspaceId,
        actor: context.event.context.user.id
      });
      const result = await change(tx, {
        workspaceId,
        actor: context.event.context.user.id,
        changeSet
      });
      if (entityId !== undefined) await refreshCompletenessBelow(tx, workspaceId, [entityId]);
      return result;
    })
    .catch(error => {
      if (error instanceof LinkConflict) {
        throw new ORPCError('CONFLICT', { message: error.message });
      }
      throw error;
    });

/** For importing a model, which makes the same changes as these procedures. */
export { router as assetLinksRouter };

export const createAssetLinksHandler = (db: DatabaseAdapter) =>
  createOrpcHandler(router, event => ({
    db,
    event: event as AuthenticatedEvent
  }));
