import { randomUUID } from 'node:crypto';
import type { EntityStatus } from '@hyllahq/api-types/entitiesContract';
import type { DatabaseAdapter } from '../../db/database';
import { setValue } from '../values/valueService';
import type { EntityDb } from './db/entitiesDatabase';

type DemoColour = { colour: string; sizes: string[] };
type DemoEntity = {
  name: string;
  brand: string;
  status: EntityStatus;
  family: string;
  colours: DemoColour[];
};

/**
 * Products spread over the default family and an `apparel` family. Apparel products have a
 * model, colour and size level.
 */
export const demoEntities: DemoEntity[] = [
  {
    name: 'Trail Backpack 30L',
    brand: 'Nordkap',
    status: 'active',
    family: 'default',
    colours: []
  },
  {
    name: 'Merino Crew Sweater',
    brand: 'Nordkap',
    status: 'active',
    family: 'apparel',
    colours: [
      { colour: 'black', sizes: ['s', 'm', 'l'] },
      { colour: 'red', sizes: ['s', 'm'] }
    ]
  },
  {
    name: 'Linen Summer Shirt',
    brand: 'Solvik',
    status: 'draft',
    family: 'apparel',
    colours: [{ colour: 'blue', sizes: ['m'] }]
  },
  {
    name: 'Insulated Water Bottle',
    brand: 'Solvik',
    status: 'draft',
    family: 'default',
    colours: []
  },
  {
    name: 'Canvas Tote Bag 2023',
    brand: 'Nordkap',
    status: 'archived',
    family: 'default',
    colours: []
  }
];

/** The number of entities the demo creates, counting every level of the trees. */
export const demoEntityCount = demoEntities.reduce(
  (sum, entity) =>
    sum + 1 + entity.colours.reduce((colours, colour) => colours + 1 + colour.sizes.length, 0),
  0
);

/**
 * Adds demo entities to the `product` type, plus an `apparel` family when missing. Does nothing
 * when the type already has entities, so it can be run again. Seed the entity types first.
 * Returns the number of entities created.
 */
export const seedDemoEntities = async (db: DatabaseAdapter, workspaceId = 'default') =>
  db.core.transaction(async tx => {
    const product = await tx.entities.getEntityTypeByCode(workspaceId, 'product');
    if (product === null) return 0;
    if (
      (
        await tx.entities.listEntities(workspaceId, {
          entity_type_id: product.id
        })
      ).length > 0
    ) {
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

    // Apparel gets a colour and size level, when the demo attributes are there
    const attributes = new Map(
      (await tx.attributes.listAttributes(workspaceId, false)).map(a => [a.code, a.id])
    );
    const features = (await tx.attributes.listGroups(workspaceId)).find(
      group => group.code === 'product_features'
    );
    const hasEnglish = (await tx.locales.listLocales(workspaceId)).some(
      locale => locale.code === 'en'
    );
    const colour = attributes.get('colour');
    const size = attributes.get('size');
    const apparelFamily = families.get('apparel')!;
    let definitionId: string | null = null;
    if (colour && size && features) {
      await tx.entities.setFamilyGroups(workspaceId, apparelFamily.id, [features.id]);
      definitionId = randomUUID();
      await tx.variants.createDefinition({
        id: definitionId,
        workspace_id: workspaceId,
        family_id: apparelFamily.id,
        code: 'colour_size',
        label: 'Colour and size',
        levels: [
          { axes: [colour], attributes: [] },
          { axes: [size], attributes: [] }
        ],
        created_at: now,
        updated_at: now
      });
    }

    let created = 0;
    const add = async (
      familyId: string,
      status: EntityStatus,
      parentId: string | null,
      tree?: {
        definitionId: string;
        axis?: { attributeId: string; value: string };
      }
    ) => {
      const entity: EntityDb = {
        id: randomUUID(),
        workspace_id: workspaceId,
        entity_type_id: product.id,
        family_id: familyId,
        parent_id: parentId,
        variant_definition_id: tree?.definitionId ?? null,
        axis_key: tree?.axis ? JSON.stringify([[tree.axis.attributeId, tree.axis.value]]) : null,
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
      if (tree?.axis) {
        await setValue(
          tx,
          { workspaceId },
          {
            entityId: entity.id,
            attributeId: tree.axis.attributeId,
            source: 'ui'
          },
          tree.axis.value,
          { allowAxis: true }
        );
      }
      created++;
      return entity;
    };

    for (const demo of demoEntities) {
      const familyId = families.get(demo.family)!.id;
      const treeId = demo.family === 'apparel' && colour && size ? definitionId : null;
      const root = await add(
        familyId,
        demo.status,
        null,
        treeId === null ? undefined : { definitionId: treeId }
      );
      // The name is localisable and only set when the demo locale is there; the brand is plain
      const nameId = attributes.get('name');
      const brandId = attributes.get('brand');
      if (nameId && hasEnglish) {
        await setValue(
          tx,
          { workspaceId },
          {
            entityId: root.id,
            attributeId: nameId,
            locale: 'en',
            source: 'ui'
          },
          demo.name
        );
      }
      if (brandId) {
        await setValue(
          tx,
          { workspaceId },
          { entityId: root.id, attributeId: brandId, source: 'ui' },
          demo.brand
        );
      }
      if (treeId === null || !colour || !size) continue;

      // Variants are drafts until the model is active
      const status = demo.status === 'active' ? 'active' : 'draft';
      // The short description is overridable: the first colour of a model words its own
      const shortId = attributes.get('short_description');
      const overrides = shortId !== undefined && hasEnglish;
      if (overrides) {
        await setValue(
          tx,
          { workspaceId },
          {
            entityId: root.id,
            attributeId: shortId,
            locale: 'en',
            source: 'ui'
          },
          `${demo.name}, a model in several colours and sizes`
        );
      }
      let first = true;
      for (const { colour: colourCode, sizes } of demo.colours) {
        const colourEntity = await add(familyId, status, root.id, {
          definitionId: treeId,
          axis: { attributeId: colour, value: colourCode }
        });
        if (overrides && first) {
          await setValue(
            tx,
            { workspaceId },
            {
              entityId: colourEntity.id,
              attributeId: shortId,
              locale: 'en',
              source: 'ui'
            },
            `${demo.name} in ${colourCode}`
          );
        }
        first = false;
        for (const sizeCode of sizes) {
          await add(familyId, status, colourEntity.id, {
            definitionId: treeId,
            axis: { attributeId: size, value: sizeCode }
          });
        }
      }
    }
    return created;
  });
