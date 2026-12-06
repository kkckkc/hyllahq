import { randomUUID } from 'node:crypto';
import type { EntityStatus } from '@hyllahq/api-types/entitiesContract';
import type { DatabaseAdapter } from '../../db/database';
import type { EntityDb } from './db/entitiesDatabase';

type DemoEntity = { status: EntityStatus; family: string; variants: EntityStatus[] };

/** Products, some with variants, spread over the default family and an `apparel` family. */
export const demoEntities: DemoEntity[] = [
  { status: 'active', family: 'default', variants: [] },
  { status: 'active', family: 'apparel', variants: ['active', 'active', 'draft'] },
  { status: 'draft', family: 'apparel', variants: ['draft'] },
  { status: 'draft', family: 'default', variants: [] },
  { status: 'archived', family: 'default', variants: [] }
];

/**
 * Adds demo entities to the `product` type, plus an `apparel` family when missing. Does nothing
 * when the type already has entities, so it can be run again. Seed the entity types first.
 * Returns the number of entities created.
 */
export const seedDemoEntities = async (db: DatabaseAdapter, workspaceId = 'default') =>
  db.core.transaction(async tx => {
    const product = await tx.entities.getEntityTypeByCode(workspaceId, 'product');
    if (product === null) return 0;
    if ((await tx.entities.listEntities(workspaceId, { entity_type_id: product.id })).length > 0) {
      return 0;
    }

    const now = new Date();
    const families = new Map(
      (await tx.entities.listFamilies(workspaceId, product.id)).map(family => [family.code, family])
    );
    if (!families.has('apparel')) {
      const apparel = {
        id: randomUUID(),
        workspace_id: workspaceId,
        entity_type_id: product.id,
        code: 'apparel',
        label: 'Apparel',
        is_default: false,
        sort_order: await tx.entities.nextFamilySortOrder(workspaceId, product.id),
        created_at: now,
        updated_at: now
      };
      await tx.entities.createFamily(apparel);
      families.set('apparel', apparel);
    }

    let created = 0;
    const add = async (familyId: string, status: EntityStatus, parentId: string | null) => {
      const entity: EntityDb = {
        id: randomUUID(),
        workspace_id: workspaceId,
        entity_type_id: product.id,
        family_id: familyId,
        parent_id: parentId,
        status,
        // Distinct times keep the list order stable
        created_at: new Date(now.getTime() + created),
        updated_at: now
      };
      await tx.entities.createEntity(entity);
      await tx.externalIdentifiers.add({
        workspace_id: workspaceId,
        system: 'erp',
        id: `ITEM-${String(created + 1).padStart(4, '0')}`,
        entity_id: entity.id,
        created_at: now
      });
      created++;
      return entity;
    };

    for (const demo of demoEntities) {
      const familyId = families.get(demo.family)!.id;
      const parent = await add(familyId, demo.status, null);
      for (const status of demo.variants) await add(familyId, status, parent.id);
    }
    return created;
  });
