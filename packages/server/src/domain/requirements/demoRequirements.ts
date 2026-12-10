import type { DatabaseAdapter } from '../../db/database';
import { refreshAllCompleteness } from '../completeness/completenessService';

type DemoRequirement = { channel: string; attributes: string[] };

// Every product needs its identity for both channels; the web shop also needs words to sell with
const productRequirements: DemoRequirement[] = [
  { channel: 'web', attributes: ['name', 'brand', 'short_description'] },
  { channel: 'print', attributes: ['name', 'description'] }
];

// Apparel is sold by material, so the web shop asks for it as well
const apparelRequirements: DemoRequirement[] = [{ channel: 'web', attributes: ['material'] }];

/**
 * Makes attributes required per channel on the `product` type and its `apparel` family, so the
 * demo records have completeness to show. Does nothing when the workspace already has
 * requirements, so it can be run again. Seed the locales, attributes and entities first.
 * Returns the number of requirements added.
 */
export const seedDemoRequirements = async (db: DatabaseAdapter, workspaceId = 'default') =>
  db.core.transaction(async tx => {
    if ((await tx.requirements.listRequirements(workspaceId)).length > 0) return 0;
    const product = await tx.entities.getEntityTypeByCode(workspaceId, 'product');
    if (product === null) return 0;

    const attributes = new Map(
      (await tx.attributes.listAttributes(workspaceId, false)).map(a => [a.code, a.id])
    );
    const channels = new Set((await tx.locales.listChannels(workspaceId)).map(c => c.code));
    const keysOf = (demo: DemoRequirement[]) =>
      demo.flatMap(({ channel, attributes: codes }) =>
        channels.has(channel)
          ? codes.flatMap(code => {
              const id = attributes.get(code);
              return id === undefined ? [] : [{ channel, attribute_id: id }];
            })
          : []
      );

    const type = keysOf(productRequirements);
    await tx.requirements.setRequirements(workspaceId, 'entity_type', product.id, type);
    let added = type.length;

    const apparel = (await tx.entities.listFamilies(workspaceId, product.id)).find(
      family => family.code === 'apparel'
    );
    if (apparel) {
      const family = keysOf(apparelRequirements);
      await tx.requirements.setRequirements(workspaceId, 'family', apparel.id, family);
      added += family.length;
    }

    await refreshAllCompleteness(tx, workspaceId);
    return added;
  });
