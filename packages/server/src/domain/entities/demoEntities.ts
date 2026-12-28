import { randomUUID } from 'node:crypto';
import type { EntityStatus } from '@hyllahq/api-types/recordBasics';
import type { DatabaseAdapter } from '../../db/database';
import { openChangeSet } from '../history/historyService';
import { rebuildProjection, setValue } from '../values/valueService';
import type { EntityDb } from './db/entitiesDatabase';
import {
  demoBrands,
  demoCatalogs,
  demoFamilies,
  demoItemId,
  demoMaterials,
  demoProducts,
  type SeedDataset,
  testProducts
} from './demoProducts';

type Tree = {
  definitionId: string;
  axis?: { attributeId: string; value: string };
};

const emptyCounts = () => ({ products: 0, variants: 0, brands: 0, materials: 0 });

/**
 * Seeds a fresh demo catalog. Leaves a workspace alone when its product type already has records.
 * Seed the locales, attributes and entity types first.
 */
export const seedDemoEntities = async (
  db: DatabaseAdapter,
  workspaceId = 'default',
  dataset: SeedDataset = 'demo'
) =>
  db.core.transaction(async tx => {
    const counts = emptyCounts();
    const product = await tx.entities.getEntityTypeByCode(workspaceId, 'product');
    if (
      !product ||
      (await tx.entities.listEntities(workspaceId, { entity_type_id: product.id })).length > 0
    ) {
      return counts;
    }

    const now = new Date();
    for (const catalog of demoCatalogs) {
      if (!(await tx.catalogs.getCatalog(workspaceId, catalog.code))) {
        await tx.catalogs.createCatalog({ ...catalog, workspace_id: workspaceId, created_at: now });
      }
    }
    // The web shop sells the retail assortment; the print catalogue shows everything
    const web = dataset === 'demo' ? await tx.locales.getChannel(workspaceId, 'web') : null;
    if (web) {
      await tx.locales.updateChannel(workspaceId, web.code, { ...web, catalog_code: 'retail' });
    }

    const families = new Map(
      (await tx.entities.listFamilies(workspaceId, product.id)).map(family => [
        family.code,
        family.id
      ])
    );
    for (const [code, label] of Object.entries(demoFamilies)) {
      if (families.has(code)) continue;
      const id = randomUUID();
      await tx.entities.createFamily({
        id,
        workspace_id: workspaceId,
        entity_type_id: product.id,
        code,
        label,
        is_default: false,
        sort_order: await tx.entities.nextFamilySortOrder(workspaceId, product.id),
        created_at: now,
        updated_at: now
      });
      families.set(code, id);
    }

    const attributes = new Map(
      (await tx.attributes.listAttributes(workspaceId, false)).map(a => [a.code, a.id])
    );
    const locales = new Set((await tx.locales.listLocales(workspaceId)).map(locale => locale.code));
    const hasWeb = (await tx.locales.getChannel(workspaceId, 'web')) !== null;
    const colour = attributes.get('colour');
    const size = attributes.get('size');
    const apparelFamily = families.get('apparel')!;
    let definition = (await tx.variants.listDefinitions(workspaceId, apparelFamily)).find(
      item => item.code === 'colour_size'
    );
    if (!definition && colour && size) {
      definition = {
        id: randomUUID(),
        workspace_id: workspaceId,
        family_id: apparelFamily,
        code: 'colour_size',
        label: 'Colour and size',
        levels: [
          { axes: [colour], attributes: [] },
          { axes: [size], attributes: [] }
        ],
        created_at: now,
        updated_at: now
      };
      await tx.variants.createDefinition(definition);
    }

    const changeSet = await openChangeSet(tx, { workspaceId, message: 'Seed demo records' });
    const staleRecords = new Set<string>();
    const context = { workspaceId, changeSet, staleRecords };
    const write = async (
      entityId: string,
      code: string,
      value: unknown,
      locale?: string,
      channel?: string
    ) => {
      const attributeId = attributes.get(code);
      if (attributeId && (locale === undefined || locales.has(locale))) {
        await setValue(
          tx,
          context,
          { entityId, attributeId, source: 'ui', locale, channel },
          value
        );
      }
    };
    const add = async (
      typeId: string,
      familyId: string,
      status: EntityStatus,
      parentId: string | null,
      createdAt: Date,
      tree?: Tree
    ) => {
      const entity: EntityDb = {
        id: randomUUID(),
        workspace_id: workspaceId,
        entity_type_id: typeId,
        family_id: familyId,
        parent_id: parentId,
        variant_definition_id: tree?.definitionId ?? null,
        axis_key: tree?.axis ? JSON.stringify([[tree.axis.attributeId, tree.axis.value]]) : null,
        status,
        created_at: createdAt,
        updated_at: createdAt
      };
      await tx.entities.createEntity(entity);
      if (tree?.axis) {
        await setValue(
          tx,
          context,
          {
            entityId: entity.id,
            attributeId: tree.axis.attributeId,
            source: 'ui'
          },
          tree.axis.value,
          { allowAxis: true }
        );
      }
      return entity.id;
    };

    const references = async (code: 'brand' | 'material', fixtures: [string, string, string][]) => {
      const ids = new Map<string, string>();
      const type = await tx.entities.getEntityTypeByCode(workspaceId, code);
      const family = type && (await tx.entities.getDefaultFamily(workspaceId, type.id));
      if (!type || !family) return ids;
      for (const [index, [key, name, description]] of fixtures.entries()) {
        const id = await add(type.id, family.id, 'active', null, new Date(now.getTime() + index));
        ids.set(key, id);
        await write(id, 'name', name, 'en');
        await write(id, 'description', description, 'en');
        for (const { code: catalog } of demoCatalogs) {
          await tx.catalogs.addToCatalog(workspaceId, id, catalog, now);
        }
      }
      return ids;
    };
    const brands = await references(
      'brand',
      Object.entries(demoBrands).map(([name, description]) => [name, name, description])
    );
    const materials = await references(
      'material',
      Object.entries(demoMaterials).map(([key, [name, description]]) => [key, name, description])
    );
    counts.brands = brands.size;
    counts.materials = materials.size;

    let created = 0;
    const addProduct = async (
      familyId: string,
      status: EntityStatus,
      parentId: string | null,
      tree?: Tree
    ) => {
      const createdAt = new Date(now.getTime() + created);
      const id = await add(product.id, familyId, status, parentId, createdAt, tree);
      await tx.externalIdentifiers.add({
        workspace_id: workspaceId,
        system: 'erp',
        id: demoItemId(created++),
        entity_id: id,
        created_at: now
      });
      return id;
    };

    const products = dataset === 'test' ? testProducts : demoProducts;
    for (const [index, demo] of products.entries()) {
      const familyId = families.get(demo.family)!;
      const definitionId = demo.colours.length > 0 ? definition?.id : undefined;
      const root = await addProduct(
        familyId,
        demo.status,
        null,
        definitionId ? { definitionId } : undefined
      );
      counts.products++;
      if (index % 4 !== 2) await tx.catalogs.addToCatalog(workspaceId, root, 'retail', now);
      if (index % 4 !== 0) await tx.catalogs.addToCatalog(workspaceId, root, 'trade', now);

      await write(root, 'name', demo.name, 'en');
      await write(root, 'brand', demo.brand);
      const manufacturer = brands.get(demo.brand);
      if (manufacturer) await write(root, 'manufacturer', manufacturer);

      const madeOf = demo.materials.flatMap(material => materials.get(material) ?? []);
      if (madeOf.length > 0) await write(root, 'made_of', madeOf);
      const materialOptions = demo.materials.filter(
        material => material !== 'glass' && material !== 'wood' && material !== 'cork'
      );
      if (materialOptions.length > 0) await write(root, 'material', materialOptions);

      await write(
        root,
        'list_price',
        [
          { amount: `${12 + (index % 90)}.90`, currency: 'EUR' },
          { amount: String(149 + (index % 90) * 10), currency: 'SEK' }
        ],
        undefined,
        hasWeb ? 'web' : undefined
      );
      await write(root, 'on_sale', index % 7 === 0);
      await write(root, 'items_per_carton', 4 + (index % 9));
      await write(root, 'launch_date', `2026-${String(1 + (index % 12)).padStart(2, '0')}-15`);
      await write(root, 'net_weight', { amount: 80 + (index % 15) * 40, unit: 'g' });
      if (demo.family === 'pantry') {
        const snack = demo.category === 'snacks';
        await write(root, 'nutrition', [
          { nutrient: 'Carbohydrates', amount: snack ? '58.0' : '5.0' },
          { nutrient: 'Protein', amount: snack ? '9.5' : '1.0' }
        ]);
        await write(root, 'shelf_life', 365);
      }

      if (index % 3 !== 2) await write(root, 'name', demo.sv, 'sv-SE');
      if (demo.status === 'active' || definitionId) {
        await write(root, 'short_description', `${demo.name} by ${demo.brand}`, 'en');
        await write(
          root,
          'description',
          `**${demo.name}** from the ${demo.brand} collection.`,
          'en'
        );
      }
      if (demo.status === 'active' && index % 3 === 0) {
        await write(root, 'short_description', `${demo.sv} från ${demo.brand}`, 'sv-SE');
        await write(
          root,
          'description',
          `**${demo.sv}** ur kollektionen från ${demo.brand}.`,
          'sv-SE'
        );
        await write(
          root,
          'short_description',
          `${demo.name} | Shop ${demo.brand}`,
          'en',
          hasWeb ? 'web' : undefined
        );
      }

      if (!definitionId || !colour || !size) continue;
      const status = demo.status === 'active' ? 'active' : 'draft';
      for (const [colourIndex, variant] of demo.colours.entries()) {
        const colourId = await addProduct(familyId, status, root, {
          definitionId,
          axis: { attributeId: colour, value: variant.colour }
        });
        counts.variants++;
        if (colourIndex === 0) {
          await write(colourId, 'short_description', `${demo.name} in ${variant.colour}`, 'en');
        }
        for (const sizeCode of variant.sizes) {
          await addProduct(familyId, status, colourId, {
            definitionId,
            axis: { attributeId: size, value: sizeCode }
          });
          counts.variants++;
        }
      }
    }

    for (const id of staleRecords) await rebuildProjection(tx, workspaceId, id);
    return counts;
  });
