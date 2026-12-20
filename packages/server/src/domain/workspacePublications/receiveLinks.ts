import { isDeepStrictEqual } from 'node:util';
import type { DatabaseAdapter } from '../../db/database';
import { recordHiddenChange, recordLinkChange } from '../assets/assetLinkHistory';
import {
  type LinkContext,
  linkIfAbsent,
  LinkRefused,
  removeLink,
  setAlt
} from '../assets/assetLinkService';
import type { AssetLinkDb } from '../assets/db/assetLinksDatabase';
import { refreshCompletenessBelow } from '../completeness/completenessService';
import type {
  PublishedHidden,
  PublishedLink,
  PublishedRecord,
  ReceivedLinks
} from './db/workspacePublicationsDatabase';

export type LinkRun = {
  workspace: string;
  sourceWorkspace: string;
  locales: ReadonlySet<string>;
};

export type LinkFailure = { code: string; message: string };

/** The asset here that one upstream became: null if it was deleted here, undefined if never made. */
export const localAsset = async (db: DatabaseAdapter, run: LinkRun, sourceId: string) => {
  const received = await db.workspacePublications.getReceivedAsset(
    run.workspace,
    run.sourceWorkspace,
    sourceId
  );
  if (received === null) return undefined;
  return (await db.assets.getAsset(run.workspace, received.asset_id)) === null
    ? null
    : received.asset_id;
};

const keyOf = (link: Pick<PublishedLink, 'asset' | 'role'>) => `${link.asset}|${link.role}`;
const hiddenKeyOf = (hidden: PublishedHidden) => `${hidden.record}|${keyOf(hidden)}`;

/**
 * Brings the asset links of a record in line with what is published. Only links made from what is
 * published are changed or removed, and only while they are as they were received: what is removed
 * here is not linked again, and a link of this workspace is never displaced.
 */
export const receiveLinks = async (
  tx: DatabaseAdapter,
  run: LinkRun,
  entityId: string,
  data: PublishedRecord,
  before: ReceivedLinks | null,
  context: () => Promise<LinkContext>
): Promise<{ links: ReceivedLinks | null; failures: LinkFailure[] }> => {
  const { workspace } = run;
  const wanted = data.links ?? [];
  const wantedHidden = data.hidden ?? [];
  const previous = before ?? { links: [], hidden: [] };
  if (
    wanted.length === 0 &&
    wantedHidden.length === 0 &&
    previous.links.length === 0 &&
    previous.hidden.length === 0
  ) {
    return { links: null, failures: [] };
  }

  const failures: LinkFailure[] = [];
  const missing = (asset: string) =>
    failures.push({
      code: 'missing_asset',
      message: `The asset ${asset} it uses could not be received`
    });
  const assets = new Map<string, string | null | undefined>();
  for (const { asset } of [...wanted, ...previous.links, ...wantedHidden, ...previous.hidden]) {
    if (!assets.has(asset)) assets.set(asset, await localAsset(tx, run, asset));
  }
  const roles = new Map((await tx.assetLinks.listRoles(workspace)).map(role => [role.code, role]));
  let changed = false;
  const change = async () => {
    changed = true;
    return context();
  };
  const listOwn = () => tx.assetLinks.listLinks(workspace, [entityId]);
  const find = (links: readonly AssetLinkDb[], link: Pick<PublishedLink, 'asset' | 'role'>) =>
    links.find(one => one.asset_id === assets.get(link.asset) && one.role_code === link.role);

  // Removed upstream; first, so that a single role is free for what takes its place
  let own = await listOwn();
  const wantedKeys = new Set(wanted.map(keyOf));
  const kept = new Set(wanted.map(link => `${assets.get(link.asset)}|${link.role}`));
  for (const link of previous.links) {
    const here = find(own, link);
    if (here === undefined || wantedKeys.has(keyOf(link))) continue;
    if (kept.has(`${here.asset_id}|${here.role_code}`)) continue;
    await removeLink(tx, await change(), here);
    own = own.filter(one => one.id !== here.id);
  }

  const next: ReceivedLinks = { links: [], hidden: [] };
  const earlier = new Map(previous.links.map(link => [keyOf(link), link]));
  for (const link of wanted) {
    const assetId = assets.get(link.asset);
    const last = earlier.get(keyOf(link));
    if (assetId === undefined) {
      missing(link.asset);
      if (last) next.links.push(last);
      continue;
    }
    if (last === undefined) {
      const role = roles.get(link.role);
      // Deleted here, the role removed here, or the single role taken by a link of this workspace
      if (assetId === null || role === undefined) continue;
      if (role.single && own.some(one => one.role_code === role.code)) continue;
      try {
        const outcome = await linkIfAbsent(
          tx,
          { workspaceId: workspace, entityId, assetId, roleCode: link.role },
          change
        );
        if (outcome === 'already_linked') continue;
      } catch (error) {
        if (!(error instanceof LinkRefused)) throw error;
        failures.push({ code: 'link_refused', message: error.message });
        continue;
      }
      own = await listOwn();
    }
    const alt = Object.fromEntries(
      Object.entries(link.alt).filter(([locale]) => run.locales.has(locale))
    );
    next.links.push({ ...link, alt });
    const here = find(own, link);
    if (here === undefined) continue;
    const current = new Map(
      (await tx.assetLinks.listAlt(workspace, [here.id])).map(one => [one.locale, one.text])
    );
    for (const locale of new Set([...Object.keys(last?.alt ?? {}), ...Object.keys(alt)])) {
      const text = current.get(locale);
      // Changed here, or as it should be
      if (text !== last?.alt[locale] || text === alt[locale]) continue;
      await setAlt(tx, await change(), here, locale, alt[locale] ?? null);
    }
  }

  // The order upstream, unless the received links have been put in another order here
  for (const role of new Set(next.links.map(link => link.role))) {
    own = await listOwn();
    const inRole = own
      .filter(link => link.role_code === role)
      .toSorted((a, b) => a.sort_order - b.sort_order);
    const idsOf = (links: readonly PublishedLink[]) =>
      links.filter(link => link.role === role).flatMap(link => find(inRole, link)?.asset_id ?? []);
    const last = idsOf(previous.links);
    const now = inRole.map(link => link.asset_id).filter(id => last.includes(id));
    if (!isDeepStrictEqual(now, last)) continue;
    const order = [...new Set(idsOf(next.links))];
    const slots = inRole.filter(link => order.includes(link.asset_id));
    for (const [index, slot] of slots.entries()) {
      const link = inRole.find(one => one.asset_id === order[index])!;
      if (link.sort_order === slot.sort_order) continue;
      const moved = { ...link, sort_order: slot.sort_order };
      const changes = await change();
      await tx.assetLinks.updateLink(moved);
      await recordLinkChange(tx, changes, link, moved);
    }
  }

  /** The link of a record above that a hide is about, if it is here. */
  const linkOf = async (hidden: PublishedHidden) => {
    const record = await tx.workspacePublications.getReceived(
      workspace,
      run.sourceWorkspace,
      hidden.record
    );
    if (record === null) return undefined;
    return find(await tx.assetLinks.listLinks(workspace, [record.entity_id]), hidden);
  };
  const hiddenHere = new Set(
    (await tx.assetLinks.listHidden(workspace, [entityId])).map(one => one.link_id)
  );
  const hiddenBefore = new Set(previous.hidden.map(hiddenKeyOf));
  for (const hidden of wantedHidden) {
    if (assets.get(hidden.asset) === undefined) missing(hidden.asset);
    // Shown here again since, which stays
    if (hiddenBefore.has(hiddenKeyOf(hidden))) {
      next.hidden.push(hidden);
      continue;
    }
    const link = await linkOf(hidden);
    if (link === undefined || hiddenHere.has(link.id)) continue;
    const changes = await change();
    await tx.assetLinks.hide(workspace, entityId, link.id, new Date());
    await recordHiddenChange(tx, changes, entityId, link, true);
    next.hidden.push(hidden);
  }
  const stillHidden = new Set(wantedHidden.map(hiddenKeyOf));
  for (const hidden of previous.hidden) {
    if (stillHidden.has(hiddenKeyOf(hidden))) continue;
    const link = await linkOf(hidden);
    if (link === undefined || !hiddenHere.has(link.id)) continue;
    const changes = await change();
    await tx.assetLinks.show(workspace, entityId, link.id);
    await recordHiddenChange(tx, changes, entityId, link, false);
  }

  if (changed) await refreshCompletenessBelow(tx, workspace, [entityId]);
  return {
    links: next.links.length === 0 && next.hidden.length === 0 ? null : next,
    failures
  };
};
