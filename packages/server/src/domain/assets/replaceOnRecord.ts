import type { Asset } from '@hyllahq/api-types/assetsContract';
import type { DatabaseAdapter } from '../../db/database';
import { refreshCompletenessBelow } from '../completeness/completenessService';
import { rolesOfEntity } from '../entities/typeAssetRoles';
import { openChangeSet } from '../history/historyService';
import { entityChain } from '../values/valueService';
import { findDuplicate } from './assetDuplicates';
import { channelsOf, recordLinkChange } from './assetLinkHistory';
import {
  linkAsset,
  linkRefusal,
  LinkConflict,
  type LinkContext,
  setAlt,
  setLinkChannels,
  setLinkHidden
} from './assetLinkService';
import {
  addUploadedAsset,
  AssetKindConflict,
  LinkedAssetConflict,
  readAsset,
  recording,
  storeFile,
  type UploadRequest,
  writeDefaultAlt
} from './assetService';
import type { AssetLinkDb, AssetRoleDb } from './db/assetLinksDatabase';
import type { AssetDb } from './db/assetsDatabase';
import { resolveAssets } from './resolveAssets';

/** The link by which a record has an asset, its own or of a record above; null when it has none. */
const findLink = async (
  db: DatabaseAdapter,
  workspaceId: string,
  entityId: string,
  linkId: string
) => {
  const link = await db.assetLinks.getLink(workspaceId, linkId);
  if (link === null) return null;
  const chain = await entityChain(db, workspaceId, entityId);
  if (!chain.includes(link.entity_id)) return null;
  const asset = await db.assets.getAsset(workspaceId, link.asset_id);
  if (asset === null) return null;
  if (asset.dam !== null) throw new LinkedAssetConflict();
  return { link, chain };
};

/** Refuses an inherited link that the record does not have the asset of. */
const requireEffective = async (
  tx: DatabaseAdapter,
  workspaceId: string,
  chain: readonly string[],
  link: AssetLinkDb
) => {
  const roles = await tx.assetLinks.listRoles(workspaceId);
  const resolved = resolveAssets({
    chain,
    links: await tx.assetLinks.listLinks(workspaceId, chain),
    hidden: await tx.assetLinks.listHidden(workspaceId, chain),
    singleRoles: new Set(roles.filter(role => role.single).map(role => role.code))
  });
  if (!resolved.some(entry => entry.link.id === link.id && entry.effective)) {
    throw new LinkConflict('The inherited asset is hidden or replaced on this record');
  }
};

/** Hides an inherited link on the record and links the asset there as the hidden link was. */
const overrideInherited = async (
  tx: DatabaseAdapter,
  context: LinkContext,
  entityId: string,
  inherited: AssetLinkDb,
  role: AssetRoleDb,
  assetId: string,
  kind: AssetDb['kind']
) => {
  const { workspaceId } = context;
  const hiding = await tx.assetLinks.listHiddenOfLink(workspaceId, inherited.id);
  await setLinkHidden(tx, context, entityId, inherited, true);
  const link = await linkAsset(tx, context, entityId, assetId, role);
  const channels = await channelsOf(tx, inherited);
  if (channels.length > 0) await setLinkChannels(tx, context, link, channels);
  // Only an image has alt text
  if (kind === 'image') {
    for (const alt of await tx.assetLinks.listAlt(workspaceId, [inherited.id])) {
      await setAlt(tx, context, link, alt.locale, alt.text);
    }
  }
  // A record below that hid the old asset does not get the new one instead
  for (const { entity_id } of hiding) {
    if ((await entityChain(tx, workspaceId, entity_id)).includes(entityId)) {
      await setLinkHidden(tx, context, entity_id, link, true);
    }
  }
  return link.id;
};

/**
 * Uploads a file as a new asset and gives it to one record in place of the asset it has by a link,
 * so that the other records keep theirs. The record's own link is pointed at the new asset; one of
 * a record above is hidden and linked anew on the record. Null when the record has no such link.
 */
export const replaceAssetOnRecord = async (
  request: UploadRequest & { entityId: string; linkId: string }
): Promise<(Asset & { link_id: string }) | null> => {
  const { db, storage, workspaceId, userId, entityId, linkId } = request;
  // Before the upload is stored, which may be large
  if ((await findLink(db, workspaceId, entityId, linkId)) === null) return null;
  const file = await storeFile(storage, workspaceId, request.body, request.maxBytes);
  const { assetId, newLinkId } = await recording(storage, workspaceId, file, () =>
    db.core.transaction(async tx => {
      const changeSet = await openChangeSet(tx, { workspaceId, actor: userId });
      const context: LinkContext = { workspaceId, actor: userId, changeSet };
      // Read again under the write lock, as the link may have changed during the upload
      const found = await findLink(tx, workspaceId, entityId, linkId);
      const role = found && (await tx.assetLinks.getRole(workspaceId, found.link.role_code));
      if (!found || !role) throw new LinkConflict('The asset was unlinked during the upload');
      const { link, chain } = found;
      if (!role.kinds.includes(file.kind)) {
        throw new AssetKindConflict(`The role '${role.code}' does not take a ${file.kind}`);
      }
      const inherited = link.entity_id !== entityId;
      // A link from before the type stopped accepting it can get a new file, but not of another
      // kind. An inherited one becomes a new link of the record, which has to be accepted.
      const replaced = await tx.assets.getAsset(workspaceId, link.asset_id);
      if (inherited || replaced?.kind !== file.kind) {
        const refusal = linkRefusal(
          await rolesOfEntity(tx, workspaceId, entityId),
          role.code,
          file.kind
        );
        if (refusal !== null) throw new AssetKindConflict(refusal);
      }
      if (inherited) await requireEffective(tx, workspaceId, chain, link);

      const duplicate = await findDuplicate(tx, workspaceId, { ...file, excludeId: null });
      const id = await addUploadedAsset(tx, request, file, duplicate);
      // Links without alt text of their own use the default of the image, which goes with it
      if (file.kind === 'image') {
        for (const alt of await tx.assets.listDefaultAlt(workspaceId, [link.asset_id])) {
          await writeDefaultAlt(tx, context, id, alt.locale, alt.text);
        }
      }
      let changed = link.id;
      if (inherited) {
        changed = await overrideInherited(tx, context, entityId, link, role, id, file.kind);
      } else {
        await tx.assetLinks.setLinkAsset(workspaceId, link.id, id);
        await recordLinkChange(tx, context, link, { ...link, asset_id: id });
      }
      await refreshCompletenessBelow(tx, workspaceId, [entityId]);
      return { assetId: id, newLinkId: changed };
    })
  );
  return { ...(await readAsset(request, assetId)), link_id: newLinkId };
};
