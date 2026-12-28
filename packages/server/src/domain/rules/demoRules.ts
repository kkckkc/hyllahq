import { randomUUID } from 'node:crypto';
import type { AttributeCondition } from '@hyllahq/api-types/recordFilter';
import { noActions } from '@hyllahq/api-types/ruleActionConversion';
import type { RuleDraft, RuleFilter } from '@hyllahq/api-types/rulesContract';
import { unscoped } from '@hyllahq/api-types/valuesContract';
import type { DatabaseAdapter } from '../../db/database';
import { openChangeSet } from '../history/historyService';
import { applyRules, rebuildProjection } from '../values/valueService';
import type { RuleDb } from './db/rulesDatabase';
import { finishedPartOf } from './ruleDrafts';

type DemoRule = Pick<RuleDb, 'code' | 'name' | 'status' | 'definition'> & { draft?: RuleDraft };

type Ids = { attribute: (code: string) => string; family: (code: string) => string };

const everywhere = { locales: [unscoped], channels: [unscoped] };

const demoRules = ({ attribute, family }: Ids): DemoRule[] => {
  const all = (...conditions: RuleFilter['conditions']): RuleFilter => ({
    match: 'all',
    conditions
  });
  const inFamilies = (...codes: string[]) => ({
    field: 'family' as const,
    op: 'any_of' as const,
    values: codes.map(family)
  });
  const filled = (code: string): AttributeCondition => ({
    field: 'attribute',
    attribute_id: attribute(code),
    op: 'is_not_empty'
  });

  const printText: RuleDraft = {
    name: 'Reuse web shop texts in print',
    record_filter: all(),
    locales: ['en', 'sv-SE'],
    channels: ['print'],
    mode: 'fill_empty',
    output: 'write',
    runs: 'on_change',
    actions: [
      {
        kind: 'copy',
        attribute_id: attribute('short_description'),
        from: { attribute_id: attribute('short_description'), channel: 'web' }
      }
    ]
  };

  return [
    {
      code: 'gross_weight',
      name: 'Gross weight with packaging',
      status: 'active',
      definition: {
        record_filter: all(filled('net_weight')),
        ...everywhere,
        mode: 'fill_empty',
        output: 'write',
        runs: 'on_change',
        actions: [
          {
            kind: 'calculate',
            attribute_id: attribute('gross_weight'),
            formula: 'round({net_weight:kg} * 1.15, 3)'
          }
        ]
      }
    },
    {
      code: 'origin_by_brand',
      name: 'Country of origin by brand',
      status: 'active',
      definition: {
        record_filter: all(),
        ...everywhere,
        mode: 'fill_empty',
        output: 'write',
        runs: 'on_change',
        actions: [
          {
            kind: 'map',
            attribute_id: attribute('country_of_origin'),
            from: { attribute_id: attribute('brand') },
            pairs: [
              { from: 'Nordkap', to: 'NO' },
              { from: 'Solvik', to: 'PT' },
              { from: 'Fjällvik', to: 'SE' },
              { from: 'Kvarnby', to: 'SE' },
              { from: 'Strandform', to: 'DK' },
              { from: 'Ängsro', to: 'SE' }
            ]
          }
        ]
      }
    },
    {
      // Run by hand, so that a new workspace is not full of requests to review
      code: 'swedish_description',
      name: 'Suggest Swedish descriptions',
      status: 'active',
      definition: {
        record_filter: all(filled('name'), filled('brand')),
        locales: ['sv-SE'],
        channels: ['web'],
        mode: 'fill_empty',
        output: 'propose',
        runs: 'manual',
        actions: [
          {
            kind: 'derive',
            attribute_id: attribute('description'),
            template: '{name} från {brand}.'
          }
        ]
      }
    },
    {
      code: 'standard_vat',
      name: 'Standard VAT rate',
      status: 'paused',
      definition: {
        record_filter: all(inFamilies('apparel', 'outdoor', 'home')),
        ...everywhere,
        mode: 'fill_empty',
        output: 'write',
        runs: 'nightly',
        actions: [{ kind: 'default', attribute_id: attribute('vat_rate'), value: 25 }]
      }
    },
    {
      code: 'food_information',
      name: 'Food has nutrition facts and shelf life',
      status: 'active',
      definition: {
        record_filter: all(inFamilies('pantry')),
        ...noActions({ locales: [unscoped], channels: ['web', 'print'] }),
        output: 'write',
        runs: 'on_change',
        check: {
          requirement: all(filled('nutrition'), filled('shelf_life')),
          severity: 'blocking',
          message: 'Food cannot be sold without nutrition facts and a shelf life. Add both.'
        }
      }
    },
    {
      code: 'plausible_weight',
      name: 'Weight is plausible',
      status: 'active',
      definition: {
        record_filter: all(inFamilies('outdoor', 'home'), filled('net_weight')),
        ...noActions({ locales: [unscoped], channels: ['web'] }),
        output: 'write',
        runs: 'on_change',
        check: {
          requirement: all({
            field: 'attribute',
            attribute_id: attribute('net_weight'),
            op: 'range',
            // In the base unit, kg
            min: '0.1'
          }),
          severity: 'warning',
          message: 'The net weight is under 100 g, which is unlikely here. Check the unit.'
        }
      }
    },
    {
      code: 'print_texts',
      name: printText.name,
      status: 'draft',
      definition: finishedPartOf(printText),
      draft: printText
    }
  ];
};

/**
 * Adds rules that show what rules can do, and writes the values of those that are active. Does
 * nothing when the workspace already has rules, so it can be run again. Seed the locales,
 * attributes and entities first. Returns the number of rules added.
 */
export const seedDemoRules = async (db: DatabaseAdapter, workspaceId = 'default') =>
  db.core.transaction(async tx => {
    if ((await tx.rules.listRules(workspaceId)).length > 0) return 0;
    const product = await tx.entities.getEntityTypeByCode(workspaceId, 'product');
    if (product === null) return 0;

    const idIn = (items: readonly { id: string; code: string }[], kind: string) => {
      const ids = new Map(items.map(({ id, code }) => [code, id]));
      return (code: string) => {
        const id = ids.get(code);
        if (id === undefined) throw new Error(`The demo rules need the ${kind} '${code}'`);
        return id;
      };
    };
    const rules = demoRules({
      attribute: idIn(await tx.attributes.listAttributes(workspaceId, false), 'attribute'),
      family: idIn(await tx.entities.listFamilies(workspaceId, product.id), 'family')
    });
    const now = new Date();
    for (const { draft = null, ...rule } of rules) {
      await tx.rules.createRule({
        ...rule,
        id: randomUUID(),
        workspace_id: workspaceId,
        entity_type_id: product.id,
        draft,
        created_at: now,
        updated_at: now,
        updated_by: null
      });
    }

    // Done here rather than by a job, so that the values are there before a job server runs
    const changeSet = await openChangeSet(tx, { workspaceId, message: 'Apply demo rules' });
    const staleRecords = new Set<string>();
    const products = await tx.entities.listEntities(workspaceId, { entity_type_id: product.id });
    for (const { id, parent_id } of products) {
      // Includes the variants below it
      if (parent_id === null) await applyRules(tx, { workspaceId, changeSet, staleRecords }, id);
    }
    for (const id of staleRecords) await rebuildProjection(tx, workspaceId, id);
    return rules.length;
  });
