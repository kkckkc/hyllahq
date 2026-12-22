import { readFile } from 'node:fs/promises';
import type { DatabaseAdapter } from '../../db/database';
import { type FileStorage, streamOf } from '../../storage/fileStorage';
import { openChangeSet } from '../history/historyService';
import { setValue } from '../values/valueService';
import { linkAsset, setAlt } from './assetLinkService';
import { removeFiles, uploadAsset } from './assetService';

const photos = [
  {
    file: 'trail-backpack',
    erpId: 'ITEM-0001',
    role: 'main',
    en: 'Forest-green 30 litre trail backpack',
    sv: 'Skogsgrön vandringsryggsäck på 30 liter'
  },
  {
    file: 'trail-backpack-detail',
    erpId: 'ITEM-0001',
    role: 'gallery',
    en: 'Backpack zipper and ripstop fabric detail',
    sv: 'Detalj av ryggsäckens dragkedja och ripstopväv'
  },
  {
    file: 'merino-sweater',
    erpId: 'ITEM-0002',
    role: 'main',
    en: 'Folded charcoal merino crew sweater',
    sv: 'Vikt antracitgrå rundhalsad merinotröja'
  },
  {
    file: 'insulated-bottle',
    erpId: 'ITEM-0013',
    role: 'main',
    en: 'Powder-blue insulated water bottle',
    sv: 'Ljusblå isolerad vattenflaska'
  }
];

/** Run after a bootstrap reset, before scoring completeness. */
export const seedDemoAssets = async (
  db: DatabaseAdapter,
  storage: FileStorage,
  userId: string,
  workspaceId = 'default'
) => {
  const mainImage = (await db.attributes.listAttributes(workspaceId, false)).find(
    attribute => attribute.code === 'main_image'
  );
  for (const photo of photos) {
    const entityId = await db.externalIdentifiers.findEntityId(workspaceId, 'erp', photo.erpId);
    const role = await db.assetLinks.getRole(workspaceId, photo.role);
    if (!entityId || !role) throw new Error(`Missing demo record or asset role for ${photo.file}`);

    const name = `${photo.file}.jpg`;
    const bytes = await readFile(new URL(`./demo-media/${name}`, import.meta.url));
    const fileKey = `bootstrap-demo-${name}`;
    try {
      await db.core.transaction(async tx => {
        const asset = await uploadAsset(
          {
            db: tx,
            storage,
            maxBytes: bytes.length,
            workspaceId,
            userId,
            name,
            body: streamOf(bytes),
            altLocales: 'all'
          },
          { fileKey }
        );
        const changeSet = await openChangeSet(tx, {
          workspaceId,
          actor: userId,
          message: 'Link demo photo'
        });
        const context = { workspaceId, actor: userId, changeSet };
        const link = await linkAsset(tx, context, entityId, asset.id, role);
        await setAlt(tx, context, link, 'en', photo.en);
        await setAlt(tx, context, link, 'sv-SE', photo.sv);
        if (role.code === 'main' && mainImage) {
          await setValue(
            tx,
            context,
            { entityId, attributeId: mainImage.id, source: 'ui' },
            asset.id
          );
        }
      });
    } catch (error) {
      await removeFiles(storage, workspaceId, { file_key: fileKey });
      throw error;
    }
  }
  return photos.length;
};
