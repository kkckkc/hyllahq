import { allowsLink, narrowRoles } from '@hyllahq/api-types/allowedAssetRoles';
import {
  assetLinksContract,
  type AssetUsage,
  type BulkLinkResult,
  type FileMatchResult
} from '@hyllahq/api-types/assetLinksContract';
import { ASSET_CONTENT_TYPES, ASSET_KINDS } from '@hyllahq/api-types/assetsContract';
import { implement, ORPCError } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import { DatabaseError } from '../../db/databaseError';
import { type AuthenticatedEvent, auditContextOf } from '../../middleware/auth';
import { enforceAccess } from '../../utils/access';
import { createOrpcHandler } from '../../utils/orpcHandler';
import { found, orConflict, requireWorkspace } from '../../utils/orpcHelpers';
import {
  refreshAllCompleteness,
  refreshCompletenessBelow
} from '../completeness/completenessService';
import { pruneTypeRoles, rolesOfType } from '../entities/typeAssetRoles';
import { openChangeSet } from '../history/historyService';
import { entityDepth, readTitles } from '../variants/variantTree';
import { valueReachesOf, viewableLocales, visibleTo } from '../workspace/recordAccess';
import { recordRights } from '../transfers/transferSupport';
import { matchFileName } from './assetFileMatch';
import {
  LinkConflict,
  LinkRefused,
  linkAsset,
  linkIfAbsent,
  listEntityAssets,
  moveLink,
  orderLinks,
  removeLink,
  setAlt,
  setLinkHidden,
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

const EXTENSION_TYPES: Record<string, keyof typeof ASSET_CONTENT_TYPES> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  tif: 'image/tiff',
  tiff: 'image/tiff',
  mp4: 'video/mp4',
  pdf: 'application/pdf'
};

/** The kind a file name promises; the upload itself goes by the content of the file. */
const kindOfName = (name: string) => {
  const type = EXTENSION_TYPES[name.slice(name.lastIndexOf('.') + 1).toLowerCase()];
  return type === undefined ? null : ASSET_CONTENT_TYPES[type];
};

const router = base.router({
  assetBulkLinks: {
    preview: base.assetBulkLinks.preview.handler(async ({ input, context }) => {
      const { workspace, system, separator, default_role, names } = input;
      const { db, event } = context;
      const access = event.context.access!;
      await requireWorkspace(db, workspace);
      const roles = await db.assetLinks.listRoles(workspace);
      const byCode = new Map(roles.map(role => [role.code, role]));
      if (default_role !== null && !byCode.has(default_role)) {
        throw badRequest(`There is no asset role '${default_role}'`);
      }
      const lookups = new Map<string, Promise<string | null>>();
      const findEntityId = (key: string) => {
        let lookup = lookups.get(key);
        if (lookup === undefined) {
          lookup = db.externalIdentifiers.findEntityId(workspace, system, key);
          lookups.set(key, lookup);
        }
        return lookup;
      };
      const matches = [];
      for (const name of names) {
        matches.push({
          name,
          match: await matchFileName(name, {
            separator,
            roles,
            defaultRole: default_role,
            findEntityId
          })
        });
      }

      const ids = [
        ...new Set(matches.flatMap(({ match }) => ('entityId' in match ? [match.entityId] : [])))
      ];
      const loaded = await Promise.all(ids.map(id => db.entities.getEntity(workspace, id)));
      const typeIds = new Map(
        loaded.flatMap(entity => (entity ? [[entity.id, entity.entity_type_id] as const] : []))
      );
      const acceptedRoles = new Map<string, Promise<AssetRoleDb[]>>();
      const acceptedBy = (typeId: string) => {
        const accepted = acceptedRoles.get(typeId) ?? rolesOfType(db, workspace, typeId);
        acceptedRoles.set(typeId, accepted);
        return accepted;
      };
      const seen = new Set(
        (
          await visibleTo(
            db,
            access,
            loaded.flatMap(entity => (entity ? [entity] : []))
          )
        ).map(entity => entity.id)
      );
      const titles = await readTitles(
        db,
        workspace,
        [...seen],
        await valueReachesOf(db, access, workspace, [...seen])
      );
      const links = new Map<string, AssetLinkDb[]>();
      const assetNames = new Map<string, string | null>();
      /** Whether the record has an asset of this file name in the role already. */
      const isLinked = async (entityId: string, role: string, name: string) => {
        const own = links.get(entityId) ?? (await db.assetLinks.listLinks(workspace, [entityId]));
        links.set(entityId, own);
        for (const link of own.filter(candidate => candidate.role_code === role)) {
          if (!assetNames.has(link.asset_id)) {
            const asset = await db.assets.getAsset(workspace, link.asset_id);
            assetNames.set(link.asset_id, asset?.name ?? null);
          }
          if (assetNames.get(link.asset_id) === name) return true;
        }
        return false;
      };

      const results: FileMatchResult[] = [];
      for (const { name, match } of matches) {
        const result: FileMatchResult = {
          name,
          identifier: match.identifier,
          entity_id: null,
          entity_type_id: null,
          title: null,
          role: null,
          order: 0,
          status: 'unknown_record'
        };
        results.push(result);
        if (!('entityId' in match)) {
          result.status = match.status;
          continue;
        }
        // A record the caller cannot see is as good as none
        if (!seen.has(match.entityId)) continue;
        const typeId = typeIds.get(match.entityId)!;
        result.entity_id = match.entityId;
        result.entity_type_id = typeId;
        result.title = titles.get(match.entityId) ?? match.entityId;
        if (match.status === 'matched') {
          result.role = match.roleCode;
          result.order = match.order;
        }
        const role = result.role === null ? undefined : byCode.get(result.role);
        const kind = kindOfName(name);
        const rights = await recordRights(db, access, workspace, match.entityId, 'data.edit');
        result.status = !rights.record
          ? 'forbidden'
          : kind === null
            ? 'unsupported_type'
            : role === undefined
              ? match.status === 'unknown_role'
                ? 'unknown_role'
                : 'no_role'
              : !(await acceptedBy(typeId)).some(accepted => accepted.code === role.code)
                ? 'role_not_allowed'
                : !allowsLink(await acceptedBy(typeId), role.code, kind)
                  ? 'role_kind_mismatch'
                  : (await isLinked(match.entityId, role.code, name))
                    ? 'already_linked'
                    : 'ok';
      }
      return results;
    }),

    link: base.assetBulkLinks.link.handler(async ({ input, context }) => {
      const { workspace, items } = input;
      const { db, event } = context;
      const actor = event.context.user.id;
      await requireWorkspace(db, workspace);
      return db.core.transaction(async tx => {
        // Opened by the first link, so that a request that links nothing is no version
        let changeSet: LinkContext['changeSet'] | undefined;
        const changes = async (): Promise<LinkContext> => {
          changeSet ??= await openChangeSet(tx, { workspaceId: workspace, actor });
          return { workspaceId: workspace, actor, changeSet };
        };
        const results: BulkLinkResult[] = [];
        const linked = new Set<string>();
        const single = new Set(
          (await tx.assetLinks.listRoles(workspace)).flatMap(role =>
            role.single ? [role.code] : []
          )
        );
        /** Records and single roles that an item has taken. */
        const taken = new Set<string>();
        for (const item of items) {
          const slot = `${item.entity_id}:${item.role}`;
          try {
            const entity = await tx.entities.getEntity(workspace, item.entity_id);
            const rights =
              entity &&
              (await recordRights(
                tx,
                event.context.access!,
                workspace,
                item.entity_id,
                'data.edit'
              ));
            if (!rights?.record) throw new LinkRefused('You do not have access to this record');
            if (taken.has(slot)) {
              throw new LinkRefused(`The role '${item.role}' takes one file per record`);
            }
            const status = await tx.core.savepoint(savepoint =>
              linkIfAbsent(
                savepoint,
                {
                  workspaceId: workspace,
                  entityId: item.entity_id,
                  assetId: item.asset_id,
                  roleCode: item.role
                },
                changes
              )
            );
            if (status === 'linked') linked.add(item.entity_id);
            if (single.has(item.role)) taken.add(slot);
            results.push({ status, message: null });
          } catch (error) {
            if (!(error instanceof LinkRefused || error instanceof DatabaseError)) throw error;
            results.push({ status: 'error', message: error.message });
          }
        }
        if (linked.size > 0) await refreshCompletenessBelow(tx, workspace, [...linked]);
        return results;
      });
    })
  },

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
        const dropped =
          (existing.kinds.some(kind => !updated.kinds.includes(kind)) ||
            (updated.single && !existing.single)) &&
          (await pruneTypeRoles(
            tx,
            auditContextOf(context.event, input.workspace),
            input.workspace,
            updated
          ));
        // Which inherited links are effective depends on `single`
        if (
          dropped ||
          updated.single !== existing.single ||
          updated.alt_required !== existing.alt_required
        ) {
          await refreshAllCompleteness(tx, input.workspace);
        }
        return toRole(updated);
      });
    }),

    delete: base.assetRoles.delete.handler(async ({ input, context }) => {
      await requireRole(context.db, input.workspace, input.role);
      try {
        await writing(context, input.workspace, async tx => {
          const required = (await tx.requirements.listAssetRequirements(input.workspace)).some(
            requirement => requirement.role_code === input.role
          );
          await tx.assetLinks.deleteRole(input.workspace, input.role);
          await pruneTypeRoles(
            tx,
            auditContextOf(context.event, input.workspace),
            input.workspace,
            // Gone, so it takes nothing
            { code: input.role, kinds: [] }
          );
          // What was required in the role went with it
          if (required) await refreshAllCompleteness(tx, input.workspace);
        });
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
      await writing(
        context,
        input.workspace,
        async (tx, link) => {
          const existing = await requireOwnLink(tx, input.workspace, input.id, input.link);
          const asset = found(
            await tx.assets.getAsset(input.workspace, existing.asset_id),
            'Asset not found'
          );
          if (asset.kind !== 'image') throw badRequest('Only an image has alt text');
          found(await tx.locales.getLocale(input.workspace, input.locale), 'Locale not found');
          await setAlt(tx, link, existing, input.locale, input.text);
        },
        input.id
      );
      return { ok: true };
    }),

    unlink: base.entityAssets.unlink.handler(async ({ input, context }) => {
      await requireEntity(context.db, input.workspace, input.id);
      await writing(
        context,
        input.workspace,
        async (tx, link) => {
          const existing = await requireOwnLink(tx, input.workspace, input.id, input.link);
          await removeLink(tx, link, existing);
        },
        input.id
      );
      return { ok: true };
    }),

    reorder: base.entityAssets.reorder.handler(async ({ input, context }) => {
      await requireEntity(context.db, input.workspace, input.id);
      await writing(context, input.workspace, (tx, link) =>
        orderLinks(tx, link, input.id, input.role, input.links)
      );
      return { ok: true };
    }),

    hide: base.entityAssets.hide.handler(async ({ input, context }) => {
      await requireEntity(context.db, input.workspace, input.id);
      await writing(
        context,
        input.workspace,
        async (tx, changes) => {
          const link = found(
            await tx.assetLinks.getLink(input.workspace, input.link),
            'Asset link not found'
          );
          await setLinkHidden(tx, changes, input.id, link, true);
        },
        input.id
      );
      return { ok: true };
    }),

    show: base.entityAssets.show.handler(async ({ input, context }) => {
      await requireEntity(context.db, input.workspace, input.id);
      await writing(
        context,
        input.workspace,
        async (tx, changes) => {
          const link = found(
            await tx.assetLinks.getLink(input.workspace, input.link),
            'Asset link not found'
          );
          await setLinkHidden(tx, changes, input.id, link, false);
        },
        input.id
      );
      return { ok: true };
    })
  },

  disallowedAssetLinks: {
    list: base.disallowedAssetLinks.list.handler(async ({ input, context }) => {
      const { workspace, id, limit, offset } = input;
      await requireWorkspace(context.db, workspace);
      const type = found(
        await context.db.entities.getEntityType(workspace, id),
        'Entity type not found'
      );
      const roles = await context.db.assetLinks.listRoles(workspace);
      const accepted = narrowRoles(roles, type.asset_roles);
      const pairs = roles.flatMap(role =>
        ASSET_KINDS.filter(kind => !allowsLink(accepted, role.code, kind)).map(kind => ({
          role: role.code,
          kind
        }))
      );
      const page = await context.db.assetLinks.listLinksOfType(workspace, id, pairs, {
        limit,
        offset
      });
      const items = await describeLinks(context, workspace, page.items);
      return {
        items: items.map(({ link, usage }) => ({
          ...usage,
          asset_id: link.asset_id,
          asset_name: link.asset_name,
          kind: link.kind
        })),
        total: page.total,
        restricted: page.items.length - items.length
      };
    })
  },

  assetUsage: {
    list: base.assetUsage.list.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      found(await context.db.assets.getAsset(input.workspace, input.id), 'Asset not found');
      const links = await context.db.assetLinks.listLinksOfAsset(input.workspace, input.id);
      const items = await describeLinks(context, input.workspace, links);
      return {
        items: items.map(({ usage }) => usage),
        restricted: links.length - items.length,
        record_count: new Set(links.map(link => link.entity_id)).size
      };
    })
  }
});

/** The links on records the caller can see, each with where it is. */
const describeLinks = async <L extends AssetLinkDb>(
  { db, event }: Context,
  workspace: string,
  links: readonly L[]
): Promise<{ link: L; usage: AssetUsage }[]> => {
  const access = event.context.access!;
  const loaded = await Promise.all(
    [...new Set(links.map(link => link.entity_id))].map(id => db.entities.getEntity(workspace, id))
  );
  const visible = await visibleTo(
    db,
    access,
    loaded.flatMap(entity => (entity ? [entity] : []))
  );
  const typeOf = new Map(visible.map(entity => [entity.id, entity.entity_type_id]));
  const seen = [...typeOf.keys()];
  const titles = await readTitles(
    db,
    workspace,
    seen,
    await valueReachesOf(db, access, workspace, seen)
  );
  const described = [];
  for (const link of links) {
    const entity_type_id = typeOf.get(link.entity_id);
    if (entity_type_id === undefined) continue;
    described.push({
      link,
      usage: {
        link_id: link.id,
        entity_id: link.entity_id,
        entity_type_id,
        title: titles.get(link.entity_id) ?? link.entity_id,
        level: await entityDepth(db, workspace, link.entity_id),
        role: link.role_code
      }
    });
  }
  return described;
};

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
      if (error instanceof LinkRefused) throw badRequest(error.message);
      throw error;
    });

/** For importing a model, which makes the same changes as these procedures. */
export { router as assetLinksRouter };

export const createAssetLinksHandler = (db: DatabaseAdapter) =>
  createOrpcHandler(router, event => ({
    db,
    event: event as AuthenticatedEvent
  }));
