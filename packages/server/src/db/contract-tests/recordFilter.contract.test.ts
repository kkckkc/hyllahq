import { randomUUID } from 'node:crypto';
import { findAttributeType } from '@hyllahq/api-types/attributeTypes/registry';
import { type Condition, isNegative, type RecordFilter } from '@hyllahq/api-types/recordFilter';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { EntityDb, EntityMatchFilter } from '../../domain/entities/db/entitiesDatabase';
import {
  type CaseTest,
  conditionCases,
  oppositeOf,
  REFERENCED
} from '../../domain/filters/conditionCases';
import { searchFilterOf } from '../../domain/filters/filterProblems';
import { searchValuesOf } from '../../domain/values/searchValues';
import type { DatabaseAdapter } from '../database';
import type { AttributeDb } from '../../domain/attributes/db/attributesDatabase';
import { databases } from './databases';

const now = new Date('2026-01-01T12:00:00.000Z');
const dates = { created_at: now, updated_at: now };
const ws = 'default';

type Held = { value: unknown; locale?: string; catalog?: string; channel?: string };

for (const { driver, create, skip } of databases) {
  describe.skipIf(skip)(`record filter (${driver})`, () => {
    let db: DatabaseAdapter;
    let dispose: () => Promise<void>;
    const type = 'type';
    const family = 'family';

    beforeEach(async () => {
      ({ db, dispose } = await create());
      await db.entities.createEntityType({
        id: type,
        workspace_id: ws,
        code: 'product',
        label: 'Product',
        plugin: null,
        icon: null,
        asset_roles: [],
        can_be_categorized: true,
        sort_order: 0,
        ...dates
      });
      await db.entities.createFamily({
        id: family,
        workspace_id: ws,
        entity_type_id: type,
        code: 'default',
        label: 'Default',
        is_default: true,
        sort_order: 0,
        ...dates
      });
      await db.attributes.createGroup({
        id: 'group',
        workspace_id: ws,
        code: 'basics',
        label: 'Basics',
        sources: null,
        scope_kind: 'global',
        scope_id: null,
        sort_order: 0,
        ...dates
      });
      await db.entities.setEntityTypeGroups(ws, type, ['group']);
    });

    afterEach(() => dispose());

    const attribute = async (id: string, kind: string, config: unknown = {}) => {
      await db.attributes.createAttribute({
        id,
        workspace_id: ws,
        code: id,
        label: id,
        description: '',
        type: kind as AttributeDb['type'],
        config: config as Record<string, unknown>,
        localizable: true,
        scopable: true,
        key_attribute: false,
        overridable: true,
        sources: null,
        scope_kind: 'global',
        scope_id: null,
        archived: false,
        sort_order: 0,
        ...dates
      });
      await db.attributes.setAttributeGroups(ws, id, ['group']);
      return { id, kind, config };
    };
    type Attribute = Awaited<ReturnType<typeof attribute>>;

    const record = (id: string, overrides: Partial<EntityDb> = {}) =>
      db.entities.createEntity({
        id,
        workspace_id: ws,
        entity_type_id: type,
        family_id: family,
        parent_id: null,
        variant_definition_id: null,
        axis_key: null,
        status: 'draft',
        ...dates,
        ...overrides
      });

    /** Indexes values as the value service does. */
    const hold = (
      id: string,
      root: string,
      { id: attribute_id, kind, config }: Attribute,
      ...held: Held[]
    ) =>
      db.values.replaceSearchValues(
        ws,
        id,
        root,
        searchValuesOf(
          id,
          held.map(({ value, locale = '', catalog = '', channel = '' }) => ({
            workspace_id: ws,
            entity_id: id,
            attribute_id,
            locale,
            catalog,
            channel,
            source: 'manual',
            state: 'active' as const,
            value,
            number:
              value === '' || value === null
                ? null
                : (findAttributeType(kind)?.number?.(value, config) ?? null),
            actor: null,
            token: null,
            job: null,
            raw_ref: null,
            source_locale: null,
            source_sequence: null,
            updated_at: now,
            reviewed_by: null,
            reviewed_at: null,
            reviewed_over: null
          })),
          () => ({ type: kind })
        )
      );

    const find = async (
      match: RecordFilter['match'],
      conditions: Condition[],
      rest: Partial<EntityMatchFilter> = {}
    ) =>
      db.entities.searchEntityIds(ws, {
        entity_type_id: type,
        filter: await searchFilterOf(db, ws, { match, conditions }),
        ...rest
      });

    it('judges every test as the shared cases say, and its opposite the other way', async () => {
      for (const id of REFERENCED) await record(id);
      for (const [index, one] of conditionCases.entries()) {
        const at = `case_${index}`;
        const about = await attribute(at, one.type, one.config);
        // The same is asked of records, and of variants that inherit the value
        await record(`${at}_held`);
        await record(`${at}_held_variant`, { parent_id: `${at}_held` });
        await record(`${at}_bare`);
        await record(`${at}_bare_variant`, { parent_id: `${at}_bare` });
        await hold(`${at}_held`, `${at}_held`, about, { value: one.value });

        const judge = async (test: CaseTest) => {
          const condition = { field: 'attribute', attribute_id: at, ...test } as Condition;
          const ids = [`${at}_held`, `${at}_bare`];
          const records = await find('all', [condition], { ids });
          const variants = await find('all', [condition], {
            level: 'variant',
            ids: ids.map(id => `${id}_variant`)
          });
          const said = `${one.type} ${JSON.stringify(one.value)}: ${JSON.stringify(test)}`;
          expect(variants, said).toEqual(records.map(id => `${id}_variant`));
          return { held: records.includes(ids[0]!), bare: records.includes(ids[1]!), said };
        };
        for (const [tests, expected] of [
          [one.holds, true],
          [one.fails, false]
        ] as const) {
          for (const test of tests) {
            const { held, bare, said } = await judge(test);
            expect(held, said).toBe(expected);
            // A record without a value has none of them, and nothing it could equal
            expect(bare, said).toBe(isNegative(test));
            if (!isNegative(test)) continue;
            const opposite = await judge(oppositeOf(test));
            expect(opposite.held, opposite.said).toBe(!held);
            expect(opposite.bare, opposite.said).toBe(false);
          }
        }
      }
    });

    it('asks whether a record or any variant of it has the value', async () => {
      const colour = await attribute('colour', 'text');
      await record('plain');
      await record('mixed');
      await record('mixed_blue', { parent_id: 'mixed' });
      await record('mixed_none', { parent_id: 'mixed' });
      await hold('plain', 'plain', colour, { value: 'red' });
      await hold('mixed', 'mixed', colour, { value: 'red' });
      await hold('mixed_blue', 'mixed', colour, { value: 'blue' });
      await hold('mixed_none', 'mixed', colour, { value: '' });
      const about = { field: 'attribute', attribute_id: 'colour' } as const;

      expect(await find('all', [{ ...about, op: 'not_equals', value: 'blue' }])).toEqual(['plain']);
      expect(await find('all', [{ ...about, op: 'is_empty' }])).toEqual([]);
      // A variant shows its own value, also an empty one, instead of the inherited one
      const variants = { level: 'variant' } as const;
      expect(await find('all', [{ ...about, op: 'is_empty' }], variants)).toEqual(['mixed_none']);
      expect(await find('all', [{ ...about, op: 'not_equals', value: 'blue' }], variants)).toEqual([
        'mixed_none'
      ]);
    });

    it('looks for text and counts values on a record and all its variants', async () => {
      const name = await attribute('name', 'text');
      const tags = await attribute('tags', 'multi_select', {
        options: ['a', 'b', 'c'].map(code => ({ code, label: code }))
      });
      for (const id of ['plain', 'mixed', 'bare']) await record(id);
      await record('mixed_more', { parent_id: 'mixed' });
      await hold('plain', 'plain', name, { value: 'Merino wool' });
      await hold('mixed', 'mixed', tags, { value: ['a'] });
      await hold('mixed_more', 'mixed', tags, { value: ['a', 'b', 'c'] });
      const named = { field: 'attribute', attribute_id: 'name' } as const;
      const tagged = { field: 'attribute', attribute_id: 'tags' } as const;

      expect(await find('all', [{ ...named, op: 'contains', text: 'merino' }])).toEqual(['plain']);
      expect(await find('all', [{ ...named, op: 'not_contains', text: 'merino' }])).toEqual([
        'bare',
        'mixed'
      ]);
      expect(await find('all', [{ ...tagged, op: 'at_least', count: 3 }])).toEqual(['mixed']);
      // A record without values has none of them; a variant with more counts for its record
      const few: Condition = { ...tagged, op: 'at_most', count: 2 };
      expect(await find('all', [few])).toEqual(['bare', 'plain']);
      expect(await find('all', [few, { ...tagged, op: 'is_not_empty' }])).toEqual([]);
      // What the reader cannot see is not told
      expect(await find('all', [few], { value_reach: [{ attributes: ['name'] }] })).toEqual([]);
    });

    it('joins conditions with all or any, about the same thing more than once', async () => {
      const tags = await attribute('tags', 'multi_select', {
        options: ['a', 'b', 'c'].map(code => ({ code, label: code }))
      });
      const held: Record<string, string[]> = { ab: ['a', 'b'], a: ['a'], c: ['c'] };
      for (const [id, value] of Object.entries(held)) {
        await record(id, id === 'c' ? { status: 'active' } : {});
        await hold(id, id, tags, { value });
      }
      const tagged = (op: 'any_of' | 'none_of', ...values: string[]): Condition => ({
        field: 'attribute',
        attribute_id: 'tags',
        op,
        values
      });
      const both = [tagged('any_of', 'a'), tagged('any_of', 'b')];
      expect(await find('all', both)).toEqual(['ab']);
      expect(await find('any', both)).toEqual(['a', 'ab']);
      expect(await find('all', [tagged('any_of', 'a'), tagged('none_of', 'b')])).toEqual(['a']);
      const inactive: Condition = { field: 'status', op: 'none_of', values: ['active'] };
      expect(await find('all', [inactive])).toEqual(['a', 'ab']);
      expect(await find('any', [inactive, tagged('any_of', 'c')])).toEqual(['a', 'ab', 'c']);
      // What the search is held to stays outside of any
      expect(await find('any', both, { ids: ['a', 'c'] })).toEqual(['a']);
      expect(await find('any', [])).toEqual(['a', 'ab', 'c']);
    });

    it('reads each condition in its own locale and channel', async () => {
      for (const code of ['en', 'sv']) {
        await db.locales.createLocale({
          workspace_id: ws,
          code,
          label: code,
          fallback_code: null,
          enabled: true,
          created_at: now
        });
      }
      const name = await attribute('name', 'text');
      await record('both');
      await record('english');
      await hold(
        'both',
        'both',
        name,
        { value: 'Oak', locale: 'en' },
        { value: 'Ek', locale: 'sv' }
      );
      await hold('english', 'english', name, { value: 'Oak', locale: 'en' });
      const about = { field: 'attribute', attribute_id: 'name' } as const;
      const swedish: Condition = { ...about, op: 'is_empty', locale: 'sv' };
      expect(await find('all', [swedish])).toEqual(['english']);
      expect(await find('all', [{ ...about, op: 'is_empty' }])).toEqual([]);
      expect(
        await find('all', [
          { ...about, op: 'equals', value: 'Oak', locale: 'en' },
          { ...about, op: 'equals', value: 'Ek', locale: 'sv' }
        ])
      ).toEqual(['both']);
    });

    it('counts only variants in the catalogs asked for, where all must hold', async () => {
      const colour = await attribute('colour', 'text');
      for (const code of ['shop', 'other']) {
        await db.catalogs.createCatalog({ workspace_id: ws, code, label: code, created_at: now });
      }
      await record('shirt');
      await record('shirt_in', { parent_id: 'shirt' });
      await record('shirt_out', { parent_id: 'shirt' });
      await hold('shirt_in', 'shirt', colour, { value: 'red' });
      await hold('shirt_out', 'shirt', colour, { value: 'blue' });
      await db.catalogs.addToCatalog(ws, 'shirt_in', 'shop', now);
      const shop: Condition = { field: 'catalog', op: 'any_of', values: ['shop'] };
      const blue = { field: 'attribute', attribute_id: 'colour' } as const;
      expect(await find('all', [shop, { ...blue, op: 'equals', value: 'red' }])).toEqual(['shirt']);
      expect(await find('all', [shop, { ...blue, op: 'equals', value: 'blue' }])).toEqual([]);
      expect(await find('all', [shop, { ...blue, op: 'not_equals', value: 'blue' }])).toEqual([
        'shirt'
      ]);
      expect(await find('any', [shop, { ...blue, op: 'equals', value: 'blue' }])).toEqual([
        'shirt'
      ]);
      expect(await find('all', [{ field: 'catalog', op: 'none_of', values: ['other'] }])).toEqual([
        'shirt'
      ]);
      expect(await find('all', [{ field: 'catalog', op: 'none_of', values: ['shop'] }])).toEqual(
        []
      );
    });

    it('says nothing about values the reader cannot see', async () => {
      const colour = await attribute('colour', 'text');
      await attribute('size', 'text');
      await db.catalogs.createCatalog({
        workspace_id: ws,
        code: 'shop',
        label: 'Shop',
        created_at: now
      });
      for (const id of ['in', 'out']) await record(id);
      await db.catalogs.addToCatalog(ws, 'in', 'shop', now);
      await hold('in', 'in', colour, { value: 'red' });
      const empty = (attribute_id: string, locale?: string): Condition => ({
        field: 'attribute',
        attribute_id,
        op: 'is_empty',
        locale
      });
      const size = [empty('size')];
      const colourless = [empty('colour')];
      expect(await find('all', size)).toEqual(['in', 'out']);
      expect(await find('all', colourless)).toEqual(['out']);
      expect(await find('all', size, { value_reach: [] })).toEqual([]);
      const only = [{ attributes: ['size'] }];
      expect(await find('all', size, { value_reach: only })).toEqual(['in', 'out']);
      expect(await find('all', colourless, { value_reach: only })).toEqual([]);
      expect(await find('any', [...colourless, ...size], { value_reach: only })).toEqual([
        'in',
        'out'
      ]);
      // Read in the catalog only, where nothing is known of the records outside of it
      const shop = [{ catalogs: ['shop'] }];
      expect(await find('all', size, { value_reach: shop })).toEqual(['in']);
      expect(await find('all', colourless, { value_reach: shop })).toEqual([]);
    });

    it('never lets records in by what is gone', async () => {
      await record('one');
      const gone = randomUUID();
      const negative: Condition[] = [
        { field: 'family', op: 'none_of', values: [gone] },
        { field: 'category', op: 'none_of', values: [gone] },
        { field: 'catalog', op: 'none_of', values: ['gone'] },
        { field: 'identifier', op: 'is_empty', system: 'gone' },
        { field: 'attribute', attribute_id: gone, op: 'is_empty' },
        { field: 'attribute', attribute_id: gone, op: 'not_equals', value: 'x' }
      ];
      for (const condition of negative) {
        expect(await find('all', [condition]), JSON.stringify(condition)).toEqual([]);
      }
      const draft: Condition = { field: 'status', op: 'any_of', values: ['draft'] };
      expect(await find('any', [negative[0]!, draft])).toEqual(['one']);
    });
  });
}
