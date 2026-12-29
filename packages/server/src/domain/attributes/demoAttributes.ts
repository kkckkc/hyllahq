import { randomUUID } from 'node:crypto';
import type { CoreAttributeType } from '@hyllahq/api-types/attributesContract';
import type { DatabaseAdapter } from '../../db/database';
import { swedishNames } from '../locales/demoLocales';

type Option = [code: string, label: string];

type DemoAttribute = {
  code: string;
  label: string;
  /** The name in Swedish */
  sv?: string;
  type: CoreAttributeType;
  config?: Record<string, unknown>;
  description?: string;
  localizable?: boolean;
  scopable?: boolean;
  key_attribute?: boolean;
  overridable?: boolean;
};

type DemoGroup = { code: string; label: string; sv?: string; attributes: DemoAttribute[] };

const options = (list: Option[]) => ({
  options: list.map(([code, label]) => ({ code, label, retired: false }))
});

const length = (unit: string) => ({ family: 'length', default_unit: unit });
const weight = (unit: string) => ({ family: 'weight', default_unit: unit });

export const demoGroups: DemoGroup[] = [
  {
    code: 'general',
    label: 'General',
    sv: 'Allmänt',
    attributes: [
      {
        code: 'name',
        label: 'Name',
        sv: 'Namn',
        type: 'text',
        config: { max_length: 120 },
        localizable: true,
        key_attribute: true
      },
      {
        code: 'short_description',
        label: 'Short description',
        sv: 'Kort beskrivning',
        type: 'text',
        config: { max_length: 300 },
        localizable: true,
        scopable: true,
        overridable: true
      },
      {
        code: 'description',
        label: 'Description',
        sv: 'Beskrivning',
        type: 'rich_text',
        localizable: true,
        scopable: true,
        overridable: true
      },
      {
        code: 'brand',
        label: 'Brand',
        sv: 'Varumärke',
        type: 'text',
        config: { max_length: 80 },
        key_attribute: true
      },
      { code: 'launch_date', label: 'Launch date', type: 'date' },
      { code: 'main_image', label: 'Main image', type: 'asset_reference' }
    ]
  },
  {
    code: 'pricing',
    label: 'Pricing',
    sv: 'Priser',
    attributes: [
      {
        code: 'list_price',
        label: 'List price',
        sv: 'Listpris',
        type: 'price',
        config: { currencies: ['EUR', 'SEK', 'USD'] },
        scopable: true
      },
      { code: 'cost_price', label: 'Cost price', type: 'price' },
      { code: 'on_sale', label: 'On sale', type: 'boolean' },
      {
        code: 'vat_rate',
        label: 'VAT rate (%)',
        type: 'number',
        config: { decimals: 1, min: 0, max: 100 }
      }
    ]
  },
  {
    code: 'dimensions',
    label: 'Dimensions',
    sv: 'Mått',
    attributes: [
      {
        code: 'width',
        label: 'Width',
        sv: 'Bredd',
        type: 'measurement',
        config: length('cm')
      },
      {
        code: 'height',
        label: 'Height',
        sv: 'Höjd',
        type: 'measurement',
        config: length('cm')
      },
      {
        code: 'depth',
        label: 'Depth',
        sv: 'Djup',
        type: 'measurement',
        config: length('cm')
      },
      {
        code: 'net_weight',
        label: 'Net weight',
        sv: 'Nettovikt',
        type: 'measurement',
        config: weight('kg')
      },
      {
        code: 'gross_weight',
        label: 'Gross weight',
        sv: 'Bruttovikt',
        type: 'measurement',
        config: weight('kg')
      },
      {
        code: 'volume',
        label: 'Volume',
        sv: 'Volym',
        type: 'measurement',
        config: { family: 'volume', default_unit: 'l' }
      }
    ]
  },
  {
    code: 'product_features',
    label: 'Product features',
    sv: 'Produktegenskaper',
    attributes: [
      {
        code: 'colour',
        label: 'Colour',
        sv: 'Färg',
        type: 'select',
        config: options([
          ['black', 'Black'],
          ['white', 'White'],
          ['red', 'Red'],
          ['blue', 'Blue'],
          ['green', 'Green']
        ])
      },
      {
        code: 'material',
        label: 'Materials',
        sv: 'Material',
        type: 'multi_select',
        config: options([
          ['cotton', 'Cotton'],
          ['wool', 'Wool'],
          ['polyester', 'Polyester'],
          ['leather', 'Leather'],
          ['linen', 'Linen'],
          ['nylon', 'Nylon'],
          ['aluminium', 'Aluminium'],
          ['steel', 'Steel']
        ])
      },
      {
        code: 'size',
        label: 'Size',
        sv: 'Storlek',
        type: 'select',
        config: options([
          ['xs', 'XS'],
          ['s', 'S'],
          ['m', 'M'],
          ['l', 'L'],
          ['xl', 'XL']
        ])
      },
      { code: 'organic', label: 'Organic', type: 'boolean' },
      {
        code: 'nutrition',
        label: 'Nutrition facts (per 100 g)',
        type: 'table',
        config: {
          columns: [
            {
              code: 'nutrient',
              label: 'Nutrient',
              kind: 'text',
              required: true
            },
            {
              code: 'amount',
              label: 'Amount',
              kind: 'decimal',
              required: true,
              unit: 'g'
            },
            {
              code: 'daily_value',
              label: 'Daily value (%)',
              kind: 'integer',
              required: false
            }
          ]
        }
      },
      {
        code: 'manufacturer',
        label: 'Manufacturer',
        type: 'entity_reference',
        config: { entity_types: ['brand'], multiple: false }
      },
      {
        code: 'made_of',
        label: 'Made of',
        type: 'entity_reference',
        config: { entity_types: ['material'], multiple: true }
      },
      {
        code: 'operating_temperature',
        label: 'Operating temperature',
        type: 'measurement',
        config: { family: 'temperature', default_unit: 'C' }
      },
      {
        code: 'power_consumption',
        label: 'Power consumption',
        type: 'measurement',
        config: { family: 'power', default_unit: 'W' }
      }
    ]
  },
  {
    code: 'logistics',
    label: 'Logistics',
    sv: 'Logistik',
    attributes: [
      { code: 'gtin', label: 'GTIN', type: 'text', config: { max_length: 14 } },
      {
        code: 'country_of_origin',
        label: 'Country of origin',
        sv: 'Ursprungsland',
        type: 'text',
        config: { max_length: 2 }
      },
      {
        code: 'items_per_carton',
        label: 'Items per carton',
        type: 'number',
        config: { decimals: 0, min: 1 }
      },
      {
        code: 'shelf_life',
        label: 'Shelf life (days)',
        type: 'number',
        config: { decimals: 0, min: 0 }
      }
    ]
  }
];

export type SeedResult = {
  groups: number;
  attributes: number;
  skipped: number;
};

/**
 * Adds the demo groups and attributes that are missing. Anything already there, matched by code,
 * is left as it is, so this can be run again and never overwrites changes.
 */
export const seedDemoAttributes = async (
  db: DatabaseAdapter,
  workspaceId = 'default'
): Promise<SeedResult> =>
  db.core.transaction(async tx => {
    const result: SeedResult = { groups: 0, attributes: 0, skipped: 0 };
    const now = new Date();

    const existingGroups = new Map(
      (await tx.attributes.listGroups(workspaceId)).map(group => [group.code, group.id])
    );
    const existingCodes = new Set(
      (await tx.attributes.listAttributes(workspaceId, true)).map(attribute => attribute.code)
    );
    let attributeOrder = await tx.attributes.nextAttributeSortOrder(workspaceId);
    let groupOrder = await tx.attributes.nextGroupSortOrder(workspaceId);

    const swedish = await swedishNames(tx, workspaceId);

    for (const group of demoGroups) {
      let groupId = existingGroups.get(group.code);
      if (groupId === undefined) {
        groupId = randomUUID();
        await tx.attributes.createGroup({
          id: groupId,
          workspace_id: workspaceId,
          code: group.code,
          label: group.label,
          labels: swedish(group.sv),
          scope_kind: 'global',
          scope_id: null,
          sort_order: groupOrder++,
          sources: null,
          created_at: now,
          updated_at: now
        });
        result.groups++;
      }

      for (const attribute of group.attributes) {
        if (existingCodes.has(attribute.code)) {
          result.skipped++;
          continue;
        }
        const attributeId = randomUUID();
        await tx.attributes.createAttribute({
          id: attributeId,
          workspace_id: workspaceId,
          code: attribute.code,
          label: attribute.label,
          labels: swedish(attribute.sv),
          description: attribute.description ?? '',
          type: attribute.type,
          config: attribute.config ?? {},
          scope_kind: 'global',
          scope_id: null,
          sort_order: attributeOrder++,
          localizable: attribute.localizable ?? false,
          scopable: attribute.scopable ?? false,
          key_attribute: attribute.key_attribute ?? false,
          overridable: attribute.overridable ?? false,
          sources: null,
          archived: false,
          created_at: now,
          updated_at: now
        });
        await tx.attributes.setAttributeGroups(workspaceId, attributeId, [groupId]);
        result.attributes++;
      }
    }
    return result;
  });
