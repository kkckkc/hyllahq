import { allowsLink } from '@hyllahq/api-types/allowedAssetRoles';
import { ORPCError } from '@orpc/server';
import { found } from '../../utils/orpcHelpers';
import { randomUUID } from 'node:crypto';
import type { EntityAsset } from '@hyllahq/api-types/assetLinksContract';
import type { DatabaseAdapter } from '../../db/database';
import type { ChangeSetHandle } from '../history/historyService';
import { rolesOfEntity } from '../entities/typeAssetRoles';
import { entityChain } from '../values/valueService';
import { isViewable } from '../workspace/recordAccess';
import {
  channelsOf,
  recordAltChange,
  recordChannelChange,
  recordHiddenChange,
  recordLinkChange
} from './assetLinkHistory';
import { toAssets } from './assetService';
import type { AssetLinkDb, AssetRoleDb } from './db/assetLinksDatabase';
import type { AssetKind } from './db/assetsDatabase';
import { resolveAssets } from './resolveAssets';

/** What the changes of one request are written under; run it in the transaction that makes them. */
export type LinkContext = {
  workspaceId: string;
  actor: string;
  changeSet: ChangeSetHandle;
};

/** The sort order after the last link of a role. */
const nextOrder = (links: readonly AssetLinkDb[], role: string) =>
  Math.max(-1, ...links.filter(link => link.role_code === role).map(link => link.sort_order)) + 1;

/** Unlinks. The records that hide the link lose the hide with it, which their history shows. */
export const removeLink = async (tx: DatabaseAdapter, context: LinkContext, link: AssetLinkDb) => {
  for (const { entity_id } of await tx.assetLinks.listHiddenOfLink(link.workspace_id, link.id)) {
    await recordHiddenChange(tx, context, entity_id, link, false);
  }
  // The alt text goes with the link, which the history of the record shows
  for (const alt of await tx.assetLinks.listAlt(link.workspace_id, [link.id])) {
    await recordAltChange(tx, context, link, alt.locale, alt.text, undefined);
  }
  // Before the delete, which takes the channels of the link with it
  await recordLinkChange(tx, context, link, undefined);
  await tx.assetLinks.deleteLink(link.workspace_id, link.id);
};

/** Sets the alt text of a link in a locale; an empty text clears it. Nothing changes if it is the same. */
export const setAlt = async (
  tx: DatabaseAdapter,
  context: LinkContext,
  link: AssetLinkDb,
  locale: string,
  text: string | null
) => {
  const current = (await tx.assetLinks.listAlt(link.workspace_id, [link.id])).find(
    alt => alt.locale === locale
  );
  const next = text?.trim() ?? '';
  if (next === '') {
    if (current === undefined) return;
    await tx.assetLinks.deleteAlt(link.workspace_id, link.id, locale);
    await recordAltChange(tx, context, link, locale, current.text, undefined);
    return;
  }
  if (current?.text === next) return;
  await tx.assetLinks.setAlt({
    workspace_id: link.workspace_id,
    link_id: link.id,
    locale,
    text: next,
    updated_by: context.actor,
    updated_at: new Date()
  });
  await recordAltChange(tx, context, link, locale, current?.text, next);
};

/**
 * Makes room in a role that allows one link per level: the link that is there moves to the role
 * `demote_to`, or is unlinked when there is none, the asset is in it already or the record does not
 * take the kind of asset in it. `roles` are the ones the record accepts. Returns the links the
 * record has afterwards.
 */
const makeRoom = async (
  tx: DatabaseAdapter,
  context: LinkContext,
  links: AssetLinkDb[],
  role: AssetRoleDb,
  roles: ReadonlyMap<string, AssetRoleDb>,
  except?: string
) => {
  if (!role.single) return links;
  let own = links;
  const target = role.demote_to === null ? undefined : roles.get(role.demote_to);
  for (const old of links.filter(link => link.role_code === role.code && link.id !== except)) {
    const asset = await tx.assets.getAsset(context.workspaceId, old.asset_id);
    const demote =
      target !== undefined &&
      asset !== null &&
      target.kinds.includes(asset.kind) &&
      !own.some(link => link.asset_id === old.asset_id && link.role_code === target.code);
    if (demote) {
      const moved = {
        ...old,
        role_code: target.code,
        sort_order: nextOrder(own, target.code)
      };
      await tx.assetLinks.updateLink(moved);
      await recordLinkChange(tx, context, old, moved);
      own = own.map(link => (link.id === old.id ? moved : link));
    } else {
      await removeLink(tx, context, old);
      own = own.filter(link => link.id !== old.id);
    }
  }
  return own;
};

export class LinkConflict extends Error {}

/** A link that cannot be made; the message can be shown to the user. */
export class LinkRefused extends Error {}

/** Why a record does not accept a kind of asset in a role, or null; `roles` are the ones it accepts. */
export const linkRefusal = (roles: readonly AssetRoleDb[], role: string, kind: AssetKind) => {
  if (allowsLink(roles, role, kind)) return null;
  return roles.some(one => one.code === role)
    ? `Records of this type do not take a ${kind} in the role '${role}'`
    : `Records of this type do not take assets in the role '${role}'`;
};

/** The roles the record accepts, which must take the asset in the role. */
const requireAccepted = async (
  tx: DatabaseAdapter,
  workspaceId: string,
  entityId: string,
  assetId: string,
  role: AssetRoleDb
) => {
  const roles = await rolesOfEntity(tx, workspaceId, entityId);
  const asset = await tx.assets.getAsset(workspaceId, assetId);
  if (asset === null) throw new LinkRefused('The asset is gone');
  if (!role.kinds.includes(asset.kind)) {
    throw new LinkRefused(`The role '${role.code}' does not take a ${asset.kind}`);
  }
  const refusal = linkRefusal(roles, role.code, asset.kind);
  if (refusal !== null) throw new LinkRefused(refusal);
  return new Map(roles.map(one => [one.code, one]));
};

/** Links an asset on a record, last in the role, making room first in a single role. */
export const linkAsset = async (
  tx: DatabaseAdapter,
  context: LinkContext,
  entityId: string,
  assetId: string,
  role: AssetRoleDb,
  id: string = randomUUID()
) => {
  const own = await tx.assetLinks.listLinks(context.workspaceId, [entityId]);
  if (own.some(link => link.asset_id === assetId && link.role_code === role.code)) {
    throw new LinkConflict('The asset is already linked in this role');
  }
  const roles = await requireAccepted(tx, context.workspaceId, entityId, assetId, role);
  const remaining = await makeRoom(tx, context, own, role, roles);
  const link: AssetLinkDb = {
    workspace_id: context.workspaceId,
    id,
    entity_id: entityId,
    asset_id: assetId,
    role_code: role.code,
    sort_order: nextOrder(remaining, role.code),
    created_by: context.actor,
    created_at: new Date()
  };
  await tx.assetLinks.createLink(link);
  await recordLinkChange(tx, context, undefined, link);
  return link;
};

/**
 * Links an asset on a record in a role unless it is linked there already, for links made in bulk.
 * `changes` is asked for only when there is something to link. Run it in a transaction, and
 * rescore the record afterwards.
 */
export const linkIfAbsent = async (
  tx: DatabaseAdapter,
  target: { workspaceId: string; entityId: string; assetId: string; roleCode: string },
  changes: () => Promise<LinkContext>
): Promise<'linked' | 'already_linked'> => {
  const { workspaceId, entityId, assetId, roleCode } = target;
  const role = await tx.assetLinks.getRole(workspaceId, roleCode);
  if (role === null) throw new LinkRefused(`There is no asset role '${roleCode}'`);
  const own = await tx.assetLinks.listLinks(workspaceId, [entityId]);
  if (own.some(link => link.asset_id === assetId && link.role_code === role.code)) {
    return 'already_linked';
  }
  // Before asking for the changes, so that a refused link opens no version
  await requireAccepted(tx, workspaceId, entityId, assetId, role);
  await linkAsset(tx, await changes(), entityId, assetId, role);
  return 'linked';
};

/** Moves a link to another role, last in it, making room first in a single role. */
export const moveLink = async (
  tx: DatabaseAdapter,
  context: LinkContext,
  link: AssetLinkDb,
  role: AssetRoleDb
) => {
  const own = await tx.assetLinks.listLinks(context.workspaceId, [link.entity_id]);
  if (own.some(other => other.asset_id === link.asset_id && other.role_code === role.code)) {
    throw new LinkConflict('The asset is already linked in this role');
  }
  const roles = await requireAccepted(tx, context.workspaceId, link.entity_id, link.asset_id, role);
  const remaining = await makeRoom(tx, context, own, role, roles, link.id);
  const moved = {
    ...link,
    role_code: role.code,
    sort_order: nextOrder(remaining, role.code)
  };
  await tx.assetLinks.updateLink(moved);
  await recordLinkChange(tx, context, link, moved);
  return moved;
};

/**
 * The links of a record and of the records above it, each with whether the record has the asset.
 * Resolution is `resolveAssets`; nothing here is stored.
 */
export const listEntityAssets = async (
  db: DatabaseAdapter,
  workspaceId: string,
  entityId: string,
  altLocales: 'all' | string[]
): Promise<EntityAsset[]> => {
  const chain = await entityChain(db, workspaceId, entityId);
  const [links, hidden, roles] = await Promise.all([
    db.assetLinks.listLinks(workspaceId, chain),
    db.assetLinks.listHidden(workspaceId, chain),
    db.assetLinks.listRoles(workspaceId)
  ]);
  const accepted = await rolesOfEntity(db, workspaceId, entityId);
  const singleRoles = new Set(roles.filter(role => role.single).map(role => role.code));
  // Nearest level first, then by role as configured; the order within a role is kept
  const roleOrder = new Map(roles.map((role, index) => [role.code, index]));
  const resolved = resolveAssets({
    chain,
    links,
    hidden,
    singleRoles
  }).toSorted(
    (a, b) =>
      a.depth - b.depth ||
      (roleOrder.get(a.link.role_code) ?? 0) - (roleOrder.get(b.link.role_code) ?? 0)
  );
  const rows = [];
  for (const assetId of new Set(resolved.map(entry => entry.link.asset_id))) {
    const asset = await db.assets.getAsset(workspaceId, assetId);
    if (asset !== null) rows.push(asset);
  }
  const assets = new Map(
    (await toAssets(db, workspaceId, rows, altLocales)).map(asset => [asset.id, asset])
  );
  const altByLink = new Map<string, Record<string, string>>();
  for (const alt of await db.assetLinks.listAlt(
    workspaceId,
    resolved.map(entry => entry.link.id)
  )) {
    if (!isViewable(altLocales, alt.locale)) continue;
    altByLink.set(alt.link_id, {
      ...altByLink.get(alt.link_id),
      [alt.locale]: alt.text
    });
  }
  const channelsByLink = new Map<string, string[]>();
  for (const { link_id, channel_code } of await db.assetDelivery.listLinkChannels(
    workspaceId,
    resolved.map(entry => entry.link.id)
  )) {
    channelsByLink.set(link_id, [...(channelsByLink.get(link_id) ?? []), channel_code]);
  }
  return resolved.flatMap(({ link, depth, hidden_here, hidden_above, effective }) => {
    const asset = assets.get(link.asset_id);
    return asset === undefined
      ? []
      : [
          {
            id: link.id,
            entity_id: link.entity_id,
            asset,
            role: link.role_code,
            sort_order: link.sort_order,
            alt: altByLink.get(link.id) ?? {},
            channels: channelsByLink.get(link.id) ?? [],
            depth,
            inherited: depth > 0,
            hidden_here,
            hidden_above,
            effective,
            allowed: allowsLink(accepted, link.role_code, asset.kind)
          }
        ];
  });
};

/** Reorders a complete role under the record write lock. */
export const orderLinks = async (
  tx: DatabaseAdapter,
  context: LinkContext,
  entityId: string,
  role: string,
  links: string[]
) => {
  const workspace = context.workspaceId;
  found(await tx.assetLinks.getRole(workspace, role), 'Asset role not found');
  const own = (await tx.assetLinks.listLinks(workspace, [entityId])).filter(
    link => link.role_code === role
  );
  const byId = new Map(own.map(link => [link.id, link]));
  if (
    new Set(links).size !== links.length ||
    links.length !== own.length ||
    !links.every(id => byId.has(id))
  ) {
    throw new ORPCError('BAD_REQUEST', {
      message: 'Name every link the record has in the role, once each'
    });
  }
  for (const [index, id] of links.entries()) {
    const before = byId.get(id)!;
    if (before.sort_order === index) continue;
    const after = { ...before, sort_order: index };
    await tx.assetLinks.updateLink(after);
    await recordLinkChange(tx, context, before, after);
  }
};

export const setLinkHidden = async (
  tx: DatabaseAdapter,
  context: LinkContext,
  entityId: string,
  link: AssetLinkDb,
  hidden: boolean
) => {
  const workspace = context.workspaceId;
  if (hidden) {
    if (
      link.entity_id === entityId ||
      !(await entityChain(tx, workspace, entityId)).includes(link.entity_id)
    ) {
      throw new ORPCError('BAD_REQUEST', {
        message: 'Only a link of a record above can be hidden; unlink your own'
      });
    }
    const existing = await tx.assetLinks.listHidden(workspace, [entityId]);
    if (existing.some(entry => entry.link_id === link.id)) return;
    await tx.assetLinks.hide(workspace, entityId, link.id, new Date());
  } else if (!(await tx.assetLinks.show(workspace, entityId, link.id))) return;
  await recordHiddenChange(tx, context, entityId, link, hidden);
};

export const setLinkChannels = async (
  tx: DatabaseAdapter,
  context: LinkContext,
  link: AssetLinkDb,
  selected: string[]
) => {
  const workspace = context.workspaceId;
  const channels = [...new Set(selected)];
  const known = new Set((await tx.locales.listChannels(workspace)).map(channel => channel.code));
  for (const code of channels) {
    if (!known.has(code))
      throw new ORPCError('BAD_REQUEST', { message: `Channel '${code}' not found` });
  }
  const before = await channelsOf(tx, link);
  await tx.assetDelivery.setLinkChannels(workspace, link.id, channels);
  await recordChannelChange(tx, context, link, before, channels);
};
