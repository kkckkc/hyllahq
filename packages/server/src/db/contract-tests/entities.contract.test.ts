import { flatSearch, type FlatSearch } from './flatSearch';
import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type {
  EntityDb,
  QuickSearchFilter,
  EntityTypeDb,
  FamilyDb
} from '../../domain/entities/db/entitiesDatabase';
import { searchValuesOf } from '../../domain/values/searchValues';
import type { DatabaseAdapter } from '../database';
import { DatabaseError } from '../databaseError';
import { databases } from './databases';

const now = new Date('2026-01-01T12:00:00.000Z');

const newType = (overrides: Partial<EntityTypeDb> = {}): EntityTypeDb => ({
  icon: null,
  asset_roles: [],
  can_be_categorized: false,
  id: randomUUID(),
  workspace_id: 'default',
  code: 'product',
  label: 'Product',
  labels: { 'sv-SE': 'Produkt' },
  plugin: null,
  sort_order: 0,
  created_at: now,
  updated_at: now,
  ...overrides
});

const newFamily = (entityTypeId: string, overrides: Partial<FamilyDb> = {}): FamilyDb => ({
  id: randomUUID(),
  workspace_id: 'default',
  entity_type_id: entityTypeId,
  code: 'default',
  label: 'Default',
  labels: { 'sv-SE': 'Standard' },
  is_default: true,
  sort_order: 0,
  created_at: now,
  updated_at: now,
  ...overrides
});

const newEntity = (
  entityTypeId: string,
  familyId: string,
  overrides: Partial<EntityDb> = {}
): EntityDb => ({
  id: randomUUID(),
  workspace_id: 'default',
  entity_type_id: entityTypeId,
  family_id: familyId,
  parent_id: null,
  variant_definition_id: null,
  axis_key: null,
  status: 'draft',
  created_at: now,
  updated_at: now,
  ...overrides
});

const codeOf = async (promise: Promise<unknown>) => {
  try {
    await promise;
  } catch (error) {
    return error instanceof DatabaseError ? error.code : error;
  }
  return null;
};

for (const { driver, create, skip } of databases) {
  describe.skipIf(skip)(`entities repository (${driver})`, () => {
    let db: DatabaseAdapter;
    let dispose: () => Promise<void>;

    beforeEach(async () => {
      ({ db, dispose } = await create());
    });

    afterEach(() => dispose());

    const typeWithFamily = async (code = 'product') => {
      const entityType = newType({ code });
      const family = newFamily(entityType.id);
      await db.entities.createEntityType(entityType);
      await db.entities.createFamily(family);
      return { entityType, family };
    };

    it('names records by the title attribute of their type', async () => {
      const { entityType, family } = await typeWithFamily();
      const other = await typeWithFamily('brand');
      const attribute = async (code: string, key_attribute: boolean, sort_order: number) => {
        const id = randomUUID();
        await db.attributes.createAttribute({
          id,
          workspace_id: 'default',
          code,
          label: code,
          description: '',
          type: 'text',
          config: {},
          localizable: false,
          scopable: false,
          key_attribute,
          overridable: true,
          sources: null,
          scope_kind: 'global',
          scope_id: null,
          archived: false,
          sort_order,
          created_at: now,
          updated_at: now
        });
        return id;
      };
      const key = await attribute('key', true, 0);
      const plain = await attribute('plain', false, 1);
      const both = newEntity(entityType.id, family.id);
      const keyOnly = newEntity(entityType.id, family.id);
      const elsewhere = newEntity(other.entityType.id, other.family.id);
      for (const entity of [both, keyOnly, elsewhere]) await db.entities.createEntity(entity);
      const write = async (entity_id: string, attribute_id: string, value: string) => {
        await db.values.upsertCandidate({
          workspace_id: 'default',
          entity_id,
          attribute_id,
          locale: '',
          catalog: '',
          channel: '',
          source: 'manual',
          state: 'active',
          value,
          number: null,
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
        });
      };
      for (const { id } of [both, elsewhere]) {
        await write(id, key, 'Key');
        await write(id, plain, 'Plain');
      }
      await write(keyOnly.id, key, 'Only key');
      const ids = [both.id, keyOnly.id, elsewhere.id];
      const titles = async (filter: { value_reach?: { attributes: string[] }[] } = {}) => {
        const found = await db.entities.entityTitles('default', ids, filter);
        return ids.map(id => found.get(id));
      };
      const automatic = ['Key', 'Only key', 'Key'];

      expect(await titles()).toEqual(automatic);
      await db.entities.setTitleAttribute('default', entityType.id, key);
      await db.entities.setTitleAttribute('default', entityType.id, plain);
      expect(await db.entities.listTitleAttributes('default')).toEqual([
        { entity_type_id: entityType.id, attribute_id: plain }
      ]);
      expect(await titles()).toEqual(['Plain', 'Only key', 'Key']);
      expect(await titles({ value_reach: [{ attributes: [key] }] })).toEqual(automatic);

      const { items } = await db.entities.searchEntities(
        'default',
        flatSearch({
          entity_type_id: entityType.id,
          limit: 10,
          offset: 0
        })
      );
      expect(new Map(items.map(({ entity, title }) => [entity.id, title]))).toEqual(
        new Map([
          [both.id, 'Plain'],
          [keyOnly.id, 'Only key']
        ])
      );
      const [hit] = await db.entities.quickSearchEntities('default', { q: both.id, limit: 10 });
      expect(hit).toMatchObject({ id: both.id, title: 'Plain' });

      expect(await codeOf(db.entities.setTitleAttribute('default', entityType.id, 'unknown'))).toBe(
        'foreign'
      );

      // A hidden attribute names no records of its type, but still those of another
      await db.entities.setHiddenAttributes('default', entityType.id, [plain, plain]);
      expect(await db.entities.listHiddenAttributes('default')).toEqual([
        { entity_type_id: entityType.id, attribute_id: plain }
      ]);
      expect(await titles()).toEqual(automatic);
      await db.entities.setHiddenAttributes('default', entityType.id, [key]);
      expect(await titles()).toEqual(['Plain', undefined, 'Key']);
      expect(
        await codeOf(db.entities.setHiddenAttributes('default', entityType.id, ['unknown']))
      ).toBe('foreign');
      await db.entities.setHiddenAttributes('default', entityType.id, []);
      expect(await db.entities.listHiddenAttributes('default')).toEqual([]);

      const familyId = both.family_id;
      await db.entities.setFamilyHiddenAttributes('default', familyId, [key, key]);
      expect(await db.entities.listFamilyHiddenAttributes('default')).toEqual([
        { family_id: familyId, attribute_id: key }
      ]);
      expect(await titles()).toEqual(['Plain', undefined, 'Key']);
      expect(
        await codeOf(db.entities.setFamilyHiddenAttributes('default', familyId, ['unknown']))
      ).toBe('foreign');
      await db.entities.setFamilyHiddenAttributes('default', familyId, []);
      expect(await db.entities.listFamilyHiddenAttributes('default')).toEqual([]);
      await db.entities.setTitleAttribute('default', entityType.id, null);
      expect(await db.entities.listTitleAttributes('default')).toEqual([]);
      expect(await titles()).toEqual(automatic);
    });

    it('titles records for a channel and its languages', async () => {
      const { entityType, family } = await typeWithFamily();
      const id = randomUUID();
      await db.attributes.createAttribute({
        id,
        workspace_id: 'default',
        code: `title-${id}`,
        label: 'Title',
        description: '',
        type: 'text',
        config: {},
        localizable: true,
        scopable: true,
        key_attribute: true,
        overridable: true,
        sources: null,
        scope_kind: 'global',
        scope_id: null,
        archived: false,
        sort_order: 0,
        created_at: now,
        updated_at: now
      });
      const entity = newEntity(entityType.id, family.id);
      await db.entities.createEntity(entity);
      const write = (locale: string, catalog: string, channel: string) =>
        db.values.upsertCandidate({
          workspace_id: 'default',
          entity_id: entity.id,
          attribute_id: id,
          locale,
          catalog,
          channel,
          source: 'manual',
          state: 'active',
          value: [locale, catalog, channel].join('/'),
          number: null,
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
        });
      const title = async (locales: string[], catalog = '', channel = '') =>
        (
          await db.entities.entityTitles('default', [entity.id], {
            scope: { locales, catalog, channel }
          })
        ).get(entity.id);

      await write('de', '', '');
      expect(await title(['sv', 'en'])).toBeUndefined();
      await write('', '', '');
      expect(await title(['sv', 'en'])).toBe('//');
      await write('en', '', '');
      await write('en', 'shop', '');
      await write('en', '', 'web');
      expect(await title(['sv', 'en'])).toBe('en//');
      expect(await title(['sv', 'en'], 'shop')).toBe('en/shop/');
      expect(await title(['sv', 'en'], 'shop', 'web')).toBe('en//web');
      await write('sv', '', '');
      expect(await title(['sv', 'en'], 'shop', 'web')).toBe('sv//');
    });

    it('reads the primary identifier each record has itself', async () => {
      const { entityType, family } = await typeWithFamily();
      const attributeId = randomUUID();
      await db.attributes.createAttribute({
        id: attributeId,
        workspace_id: 'default',
        code: 'sku',
        label: 'SKU',
        description: '',
        type: 'text',
        config: { unique: true },
        localizable: false,
        scopable: false,
        key_attribute: false,
        overridable: true,
        sources: null,
        scope_kind: 'global',
        scope_id: null,
        archived: false,
        sort_order: 0,
        created_at: now,
        updated_at: now
      });
      const parent = newEntity(entityType.id, family.id);
      const variant = newEntity(entityType.id, family.id, { parent_id: parent.id });
      for (const entity of [parent, variant]) await db.entities.createEntity(entity);
      await db.values.replaceSearchValues('default', parent.id, parent.id, [
        {
          attribute_id: attributeId,
          locale: '',
          catalog: '',
          channel: '',
          value_key: 'SKU-1',
          text: 'SKU-1',
          number: null
        }
      ]);
      const read = async (filter: { value_reach?: { attributes: string[] }[] } = {}) =>
        Object.fromEntries(
          await db.entities.primaryIdentifiersOf('default', [parent.id, variant.id], filter)
        );
      const choose = (
        identifier: Parameters<typeof db.entities.setPrimaryIdentifier>[2]
      ): Promise<void> => db.entities.setPrimaryIdentifier('default', entityType.id, identifier);

      expect(await read()).toEqual({});
      const byAttribute = { kind: 'attribute' as const, attribute_id: attributeId };
      await choose(byAttribute);
      expect(await db.entities.listPrimaryIdentifiers('default')).toEqual([
        { entity_type_id: entityType.id, identifier: byAttribute }
      ]);
      // The family does not have the attribute yet
      expect(await read()).toEqual({});
      const groupId = randomUUID();
      await db.attributes.createGroup({
        id: groupId,
        workspace_id: 'default',
        code: 'basics',
        label: 'Basics',
        sources: null,
        scope_kind: 'global',
        scope_id: null,
        sort_order: 0,
        created_at: now,
        updated_at: now
      });
      await db.attributes.setAttributeGroups('default', attributeId, [groupId]);
      await db.entities.setFamilyGroups('default', family.id, [groupId]);
      expect(await read()).toEqual({ [parent.id]: 'SKU-1' });
      expect(await read({ value_reach: [{ attributes: [attributeId] }] })).toEqual({
        [parent.id]: 'SKU-1'
      });
      expect(await read({ value_reach: [{ attributes: [] }] })).toEqual({});

      const byType = { kind: 'identifier_type' as const, code: 'erp' };
      await db.entities.createIdentifierType({
        workspace_id: 'default',
        entity_type_id: entityType.id,
        code: 'erp',
        label: 'ERP',
        format: 'text'
      });
      await choose(byType);
      for (const [id, day] of [
        ['A-2', 3],
        ['B-1', 2]
      ] as const) {
        await db.externalIdentifiers.add({
          workspace_id: 'default',
          system: 'erp',
          id,
          entity_id: variant.id,
          created_at: new Date(Date.UTC(2026, 0, day))
        });
      }
      expect(await read()).toEqual({ [variant.id]: 'B-1' });

      expect(await codeOf(db.entities.deleteIdentifierType('default', entityType.id, 'erp'))).toBe(
        'foreign'
      );
      await choose(null);
      expect(await db.entities.listPrimaryIdentifiers('default')).toEqual([]);
      expect(await codeOf(choose({ kind: 'attribute', attribute_id: 'unknown' }))).toBe('foreign');
      expect(await codeOf(choose({ kind: 'identifier_type', code: 'gtin' }))).toBe('foreign');
      expect(await db.entities.deleteIdentifierType('default', entityType.id, 'erp')).toBe(true);
    });

    it('finds the records with an outdated translation, on them or inherited', async () => {
      const { entityType, family } = await typeWithFamily();
      // Each record with its ancestors, the record first
      const chains = new Map<string, string[]>();
      const record = async (parentId: string | null = null) => {
        const entity = newEntity(entityType.id, family.id, { parent_id: parentId });
        await db.entities.createEntity(entity);
        chains.set(entity.id, [entity.id, ...(parentId === null ? [] : chains.get(parentId)!)]);
        return entity.id;
      };
      const attributeId = randomUUID();
      await db.attributes.createAttribute({
        id: attributeId,
        workspace_id: 'default',
        code: 'name',
        label: 'Name',
        description: '',
        type: 'text',
        config: {},
        localizable: true,
        scopable: false,
        key_attribute: false,
        overridable: true,
        sources: null,
        scope_kind: 'global',
        scope_id: null,
        archived: false,
        sort_order: 0,
        created_at: now,
        updated_at: now
      });

      let sequence = 0;
      const changed = async (entityId: string) => {
        const id = randomUUID();
        await db.values.createChangeSet({
          id,
          workspace_id: 'default',
          sequence: ++sequence,
          actor: null,
          token: null,
          job: null,
          source: 'ui',
          message: null,
          created_at: now
        });
        await db.values.insertValueChanges([
          {
            change_set_id: id,
            ordinal: 0,
            entity_id: entityId,
            attribute_id: attributeId,
            locale: 'en',
            catalog: '',
            channel: '',
            source: 'ui',
            old_state: null,
            new_state: 'active',
            old_value: null,
            new_value: 'Chair'
          }
        ]);
      };
      /** A translation of the source as it was after the latest change so far. */
      const translated = (entityId: string) =>
        db.values.upsertCandidate({
          workspace_id: 'default',
          entity_id: entityId,
          attribute_id: attributeId,
          locale: 'sv',
          catalog: '',
          channel: '',
          source: 'ui',
          state: 'active',
          value: 'Stol',
          number: null,
          actor: null,
          token: null,
          job: null,
          raw_ref: null,
          source_locale: 'en',
          source_sequence: sequence,
          updated_at: now,
          reviewed_by: null,
          reviewed_at: null,
          reviewed_over: null
        });

      // Changed on the record itself
      const own = await record();
      await changed(own);
      await translated(own);
      await changed(own);
      // Translated on a variant of a variant, changed on the root it inherits from
      const inherited = await record();
      const deep = await record(await record(inherited));
      await changed(inherited);
      await translated(deep);
      await changed(inherited);
      // Changed below the translation, which it does not inherit from, and not changed since
      const current = await record();
      const below = await record(current);
      await translated(current);
      await changed(below);
      // What the value service does after a write
      for (const chain of chains.values()) {
        await db.values.refreshOutdatedTranslations('default', chain);
      }

      const outdated = async (filter: FlatSearch = {}) =>
        (
          await db.entities.searchEntities(
            'default',
            flatSearch({
              entity_type_id: entityType.id,
              outdated_locale: 'sv',
              limit: 10,
              offset: 0,
              ...filter
            })
          )
        ).items
          .map(item => item.entity.id)
          .toSorted();
      expect(await outdated()).toEqual([own, inherited].toSorted());
      expect(await outdated({ outdated_locale: 'de' })).toEqual([]);
      // The lowest variants, also when it is one above them that has the translation
      expect(await outdated({ level: 'variant' })).toEqual([deep]);
      const child = await record(own);
      expect(await outdated({ level: 'variant' })).toEqual([deep, child].toSorted());

      // A reader limited to a catalog sees only the translations of its records
      await db.catalogs.createCatalog({
        workspace_id: 'default',
        code: 'shop',
        label: 'Shop',
        created_at: now
      });
      await db.catalogs.addToCatalog('default', inherited, 'shop', now);
      expect(await outdated({ value_reach: [{ catalogs: ['shop'] }] })).toEqual([inherited]);
      expect(await outdated({ value_reach: [{ locales: ['en'] }] })).toEqual([]);
    });

    it('matches any of several criteria, and variants by the values they show', async () => {
      const { entityType, family } = await typeWithFamily();
      const group = randomUUID();
      await db.attributes.createGroup({
        id: group,
        workspace_id: 'default',
        code: 'basics',
        label: 'Basics',
        sources: null,
        scope_kind: 'global',
        scope_id: null,
        sort_order: 0,
        created_at: now,
        updated_at: now
      });
      await db.entities.setEntityTypeGroups('default', entityType.id, [group]);
      const attribute = async (code: string) => {
        const id = randomUUID();
        await db.attributes.createAttribute({
          id,
          workspace_id: 'default',
          code,
          label: code,
          description: '',
          type: 'text',
          config: {},
          localizable: true,
          scopable: true,
          key_attribute: false,
          overridable: true,
          sources: null,
          scope_kind: 'global',
          scope_id: null,
          archived: false,
          sort_order: 0,
          created_at: now,
          updated_at: now
        });
        await db.attributes.setAttributeGroups('default', id, [group]);
        return id;
      };
      const colour = await attribute('colour');
      const names = new Map<string, string>();
      const record = async (
        name: string,
        parent: { id: string; root: string } | null = null,
        overrides: Partial<EntityDb> = {}
      ) => {
        const entity = newEntity(entityType.id, family.id, {
          parent_id: parent?.id ?? null,
          ...overrides
        });
        await db.entities.createEntity(entity);
        names.set(entity.id, name);
        return { id: entity.id, root: parent?.root ?? entity.id };
      };
      type Held = { value: string; locale?: string; channel?: string };
      const hold = (at: { id: string; root: string }, ...values: Held[]) =>
        db.values.replaceSearchValues(
          'default',
          at.id,
          at.root,
          values.map(({ value, locale = '', channel = '' }) => ({
            attribute_id: colour,
            locale,
            catalog: '',
            channel,
            value_key: value,
            text: value,
            number: null
          }))
        );
      const shirt = await record('shirt');
      const slim = await record('slim', shirt);
      const slimSmall = await record('slim small', slim, { status: 'active' });
      const slimLarge = await record('slim large', slim);
      const loose = await record('loose', shirt);
      const alone = await record('alone', null, { status: 'active' });
      await hold(shirt, { value: 'red' });
      // Nearer values are read instead: for everyone, and for one locale or channel only
      await hold(slimLarge, { value: 'blue' });
      await hold(loose, { value: 'grey', locale: 'sv' }, { value: 'pink', channel: 'web' });
      await hold(alone, { value: 'red' });

      const find = async (filter: FlatSearch) => {
        const asked = { entity_type_id: entityType.id, ...filter };
        const { items, total } = await db.entities.searchEntities(
          'default',
          flatSearch({
            ...asked,
            limit: 50,
            offset: 0
          })
        );
        const found = items.map(item => item.entity.id).toSorted();
        expect(await db.entities.searchEntityIds('default', flatSearch(asked))).toEqual(found);
        expect(total).toBe(found.length);
        return found.map(id => names.get(id)).toSorted();
      };
      const is = (...values: string[]) => ({
        attribute_filters: [{ attribute_id: colour, values }]
      });
      const variant = { level: 'variant' as const };

      // Only the lowest level, and never a record without variants
      expect(await find(variant)).toEqual(['loose', 'slim large', 'slim small']);
      expect(await find({ ...variant, ids: [slim.id, slimSmall.id] })).toEqual(['slim small']);
      expect(await find({ ...variant, status: 'active' })).toEqual(['slim small']);

      expect(await find(is('red'))).toEqual(['alone', 'shirt']);
      expect(await find({ ...variant, ...is('red') })).toEqual(['loose', 'slim small']);
      expect(await find({ ...variant, ...is('blue') })).toEqual(['slim large']);
      expect(await find({ ...variant, ...is('red'), locale: 'en' })).toEqual([
        'loose',
        'slim small'
      ]);
      expect(await find({ ...variant, ...is('red'), locale: 'sv' })).toEqual(['slim small']);
      expect(await find({ ...variant, q: 'red' })).toEqual(['loose', 'slim small']);
      expect(await find({ ...variant, q: 'blue' })).toEqual(['slim large']);
      expect(await find({ ...variant, q: slimLarge.id })).toEqual(['slim large']);
      expect(await find({ q: 'blue' })).toEqual([]);

      await db.locales.createChannel({
        workspace_id: 'default',
        code: 'web',
        label: 'Web',
        locale_codes: [],
        catalog_code: null,
        category_trees: [],
        syndication_level: null,
        currency_codes: [],
        attribute_mappings: [],
        templates: [],
        created_at: now
      });
      expect(await find({ ...variant, ...is('red'), channel: 'web' })).toEqual(['slim small']);
      expect(await find({ ...variant, ...is('pink'), channel: 'web' })).toEqual(['loose']);

      // Identifiers, completeness and signals are the variant's own
      await db.externalIdentifiers.add({
        workspace_id: 'default',
        system: 'erp',
        id: 'LOOSE-1',
        entity_id: loose.id,
        created_at: now
      });
      expect(await find({ ...variant, identifier_system: 'erp' })).toEqual(['loose']);
      expect(await find({ identifier_system: 'erp' })).toEqual(['shirt']);
      for (const { id } of [shirt, slimSmall]) {
        await db.completeness.replaceForEntity('default', id, [
          { channel: 'web', locale: 'sv', required: 2, filled: 1, missing: [] }
        ]);
      }
      const incomplete = {
        completeness_channel: 'web',
        completeness_locale: 'sv',
        completeness_max: 99
      };
      expect(await find({ ...variant, ...incomplete })).toEqual(['slim small']);
      const rated = (entity_id: string, value_number: number) => ({
        workspace_id: 'default',
        entity_id,
        channel_code: 'web',
        locale: '',
        kind: 'rating' as const,
        date: '2026-01-01',
        value_number,
        value_text: null,
        received_at: now
      });
      await db.signals.upsertSignals([rated(shirt.id, 1), rated(slimSmall.id, 2)]);
      const poor = { signal_channel: 'web', signal_kind: 'rating' as const, signal_max: 3 };
      expect(await find({ ...variant, ...poor })).toEqual(['slim small']);
      expect(await find(poor)).toEqual(['shirt']);

      // Any of several, next to what must always match
      expect(await find({ any_of: [{ status: 'active' }, poor] })).toEqual(['alone', 'shirt']);
      expect(await find({ any_of: [{ status: 'active' }, poor], ids: [shirt.id] })).toEqual([
        'shirt'
      ]);
      expect(await find({ any_of: [{ status: 'archived' }] })).toEqual([]);
      expect(await find({ ...variant, any_of: [is('blue'), { status: 'active' }] })).toEqual([
        'slim large',
        'slim small'
      ]);
      const counted = await db.entities.countFacets(
        'default',
        flatSearch({
          entity_type_id: entityType.id,
          ...variant,
          any_of: [is('blue'), { status: 'active' }]
        }),
        ['status']
      );
      expect(counted['status']!.toSorted((a, b) => a.value.localeCompare(b.value))).toEqual([
        { value: 'active', count: 1 },
        { value: 'draft', count: 1 }
      ]);

      // What the user may see holds in each of them
      const any = { any_of: [is('red'), is('blue')] };
      expect(await find({ ...any, value_reach: [] })).toEqual([]);
      expect(await find({ ...any, value_reach: [{ attributes: [colour] }] })).toEqual([
        'alone',
        'shirt'
      ]);
      await db.catalogs.createCatalog({
        workspace_id: 'default',
        code: 'shop',
        label: 'Shop',
        created_at: now
      });
      await db.catalogs.addToCatalog('default', slim.id, 'shop', now);
      expect(await find({ ...any, in_catalogs: ['shop'] })).toEqual(['shirt']);
      expect(await find({ ...variant, ...any, in_catalogs: ['shop'] })).toEqual([
        'slim large',
        'slim small'
      ]);
      expect(await find({ ...variant, any_of: [{ catalog: 'shop' }, poor] })).toEqual([
        'slim large',
        'slim small'
      ]);
    });

    it('round-trips entity types and families', async () => {
      const { entityType, family } = await typeWithFamily();
      expect(await db.entities.getEntityType('default', entityType.id)).toEqual(entityType);
      expect(await db.entities.getEntityTypeByCode('default', 'product')).toEqual(entityType);
      expect(await db.entities.listEntityTypes('default')).toEqual([entityType]);
      expect(await db.entities.getFamily('default', family.id)).toEqual(family);
      expect(await db.entities.getDefaultFamily('default', entityType.id)).toEqual(family);
      expect(await db.entities.listFamilies('default', entityType.id)).toEqual([family]);
    });

    it('keeps plugin types and their namespaced codes', async () => {
      const entityType = newType({ code: 'dpp.battery', plugin: 'dpp' });
      await db.entities.createEntityType(entityType);
      expect(await db.entities.getEntityTypeByCode('default', 'dpp.battery')).toEqual(entityType);
    });

    it('rejects duplicate codes and a second default family', async () => {
      const { entityType } = await typeWithFamily();
      expect(await codeOf(db.entities.createEntityType(newType()))).toBe('unique');
      expect(await codeOf(db.entities.createFamily(newFamily(entityType.id)))).toBe('unique');
      expect(
        await codeOf(
          db.entities.createFamily(newFamily(entityType.id, { code: 'other', is_default: true }))
        )
      ).toBe('unique');
      await db.entities.createFamily(
        newFamily(entityType.id, {
          code: 'other',
          is_default: false,
          sort_order: 1
        })
      );
    });

    it('rejects unknown workspaces and types', async () => {
      expect(await codeOf(db.entities.createEntityType(newType({ workspace_id: 'other' })))).toBe(
        'foreign'
      );
      expect(await codeOf(db.entities.createFamily(newFamily(randomUUID())))).toBe('foreign');
    });

    it('is isolated per workspace', async () => {
      const { entityType, family } = await typeWithFamily();
      expect(await db.entities.getEntityType('other', entityType.id)).toBeNull();
      expect(await db.entities.getFamily('other', family.id)).toBeNull();
      expect(await db.entities.listEntityTypes('other')).toEqual([]);
      expect(await db.entities.listEntities('other', {})).toEqual([]);
    });

    it('updates mutable fields only', async () => {
      const { entityType, family } = await typeWithFamily();
      const later = new Date(now.getTime() + 1000);
      expect(
        await db.entities.updateEntityType({
          id: entityType.id,
          workspace_id: 'default',
          label: 'Goods',
          icon: 'tag',
          sort_order: 2,
          updated_at: later
        })
      ).toBe(true);
      expect(await db.entities.getEntityType('default', entityType.id)).toEqual({
        ...entityType,
        label: 'Goods',
        icon: 'tag',
        sort_order: 2,
        updated_at: later
      });
      await db.entities.updateEntityType({
        id: entityType.id,
        workspace_id: 'default',
        sort_order: 3,
        updated_at: later
      });
      expect(await db.entities.getEntityType('default', entityType.id)).toMatchObject({
        icon: 'tag',
        sort_order: 3
      });
      await db.entities.updateEntityType({
        id: entityType.id,
        workspace_id: 'default',
        icon: null,
        updated_at: later
      });
      expect(await db.entities.getEntityType('default', entityType.id)).toMatchObject({
        icon: null,
        label: 'Goods'
      });
      expect(
        await db.entities.updateFamily({
          id: family.id,
          workspace_id: 'default',
          label: 'Std',
          sort_order: 1,
          updated_at: later
        })
      ).toBe(true);
      expect(await db.entities.getFamily('default', family.id)).toMatchObject({
        code: 'default',
        label: 'Std',
        is_default: true
      });
      expect(
        await db.entities.updateFamily({
          id: randomUUID(),
          workspace_id: 'default',
          label: 'x',
          sort_order: 0,
          updated_at: later
        })
      ).toBe(false);
    });

    it('keeps the asset roles of a type', async () => {
      const { entityType } = await typeWithFamily();
      const stored = async () =>
        (await db.entities.getEntityType('default', entityType.id))?.asset_roles;
      const update = (asset_roles?: EntityTypeDb['asset_roles']) =>
        db.entities.updateEntityType({
          id: entityType.id,
          workspace_id: 'default',
          asset_roles,
          updated_at: now
        });
      expect(await stored()).toEqual([]);
      await update([]);
      expect(await stored()).toEqual([]);
      const some: EntityTypeDb['asset_roles'] = [
        { role: 'main', kinds: null },
        { role: 'size_chart', kinds: ['document'] }
      ];
      await update(some);
      await update();
      expect(await stored()).toEqual(some);
      expect((await db.entities.listEntityTypes('default'))[0]?.asset_roles).toEqual(some);
      const created = newType({ code: 'brand', asset_roles: [] });
      await db.entities.createEntityType(created);
      expect(await db.entities.getEntityTypeByCode('default', 'brand')).toEqual(created);
    });

    it('keeps whether records of a type can be categorized', async () => {
      const { entityType } = await typeWithFamily();
      const update = (can_be_categorized?: boolean) =>
        db.entities.updateEntityType({
          id: entityType.id,
          workspace_id: 'default',
          can_be_categorized,
          updated_at: now
        });
      const stored = async () =>
        (await db.entities.getEntityType('default', entityType.id))?.can_be_categorized;
      expect(await stored()).toBe(false);
      await update(true);
      await update();
      expect(await stored()).toBe(true);
      await update(false);
      expect(await stored()).toBe(false);
    });

    it('numbers new items after the last one', async () => {
      expect(await db.entities.nextEntityTypeSortOrder('default')).toBe(0);
      const { entityType } = await typeWithFamily();
      await db.entities.updateEntityType({
        id: entityType.id,
        workspace_id: 'default',
        label: 'x',
        sort_order: 4,
        updated_at: now
      });
      expect(await db.entities.nextEntityTypeSortOrder('default')).toBe(5);
      expect(await db.entities.nextFamilySortOrder('default', entityType.id)).toBe(1);
    });

    it('stores base groups and family groups in order, and replaces them', async () => {
      const { entityType, family } = await typeWithFamily();
      const groups = ['a', 'b'].map((code, index) => ({
        id: randomUUID(),
        workspace_id: 'default',
        code,
        label: code,
        scope_kind: 'global' as const,
        scope_id: null,
        sort_order: index,
        sources: null,
        created_at: now,
        updated_at: now
      }));
      for (const group of groups) await db.attributes.createGroup(group);
      const [a, b] = groups.map(group => group.id) as [string, string];

      await db.entities.setEntityTypeGroups('default', entityType.id, [b, a, b]);
      expect(await db.entities.listEntityTypeGroups('default')).toEqual([
        { owner_id: entityType.id, group_id: b },
        { owner_id: entityType.id, group_id: a }
      ]);
      await db.entities.setEntityTypeGroups('default', entityType.id, [a]);
      expect(await db.entities.listEntityTypeGroups('default')).toEqual([
        { owner_id: entityType.id, group_id: a }
      ]);

      await db.entities.setFamilyGroups('default', family.id, [b]);
      expect(await db.entities.listFamilyGroups('default')).toEqual([
        { owner_id: family.id, group_id: b }
      ]);
      expect(await codeOf(db.entities.setFamilyGroups('default', family.id, [randomUUID()]))).toBe(
        'foreign'
      );

      // Groups in use cannot be deleted
      expect(await codeOf(db.core.transaction(tx => tx.attributes.deleteGroup('default', a)))).toBe(
        'foreign'
      );
    });

    it('creates entities with system fields and lists them with filters', async () => {
      const { entityType, family } = await typeWithFamily();
      const other = await typeWithFamily('brand');
      const parent = newEntity(entityType.id, family.id);
      const variant = newEntity(entityType.id, family.id, {
        parent_id: parent.id,
        created_at: new Date(now.getTime() + 1)
      });
      const brand = newEntity(other.entityType.id, other.family.id, {
        status: 'active'
      });
      for (const entity of [parent, variant, brand]) await db.entities.createEntity(entity);

      expect(await db.entities.getEntity('default', variant.id)).toEqual(variant);
      expect(await db.entities.listEntities('default', {})).toHaveLength(3);
      expect(
        await db.entities.listEntities('default', {
          entity_type_id: entityType.id
        })
      ).toEqual([parent, variant]);
      expect(await db.entities.listEntities('default', { parent_id: parent.id })).toEqual([
        variant
      ]);
      expect(
        await db.entities.listEntities('default', {
          family_id: other.family.id
        })
      ).toEqual([brand]);
    });

    it('reads several entities at once and filters by status', async () => {
      const { entityType, family } = await typeWithFamily();
      const draft = newEntity(entityType.id, family.id);
      const active = newEntity(entityType.id, family.id, { status: 'active' });
      for (const entity of [draft, active]) await db.entities.createEntity(entity);

      const read = await db.entities.getEntities('default', [active.id, draft.id, randomUUID()]);
      expect(read.toSorted((a, b) => (a.id < b.id ? -1 : 1))).toEqual(
        [draft, active].toSorted((a, b) => (a.id < b.id ? -1 : 1))
      );
      expect(await db.entities.getEntities('default', [])).toEqual([]);
      expect(
        await db.entities.listEntityIdsAfter('default', { status: 'active' }, null, 10)
      ).toEqual([active.id]);
    });

    it('pages through entity ids', async () => {
      const { entityType, family } = await typeWithFamily();
      const entities = Array.from({ length: 5 }, () => newEntity(entityType.id, family.id));
      for (const entity of entities) await db.entities.createEntity(entity);
      const ids = entities.map(entity => entity.id);

      const first = await db.entities.listEntityIdsAfter('default', {}, null, 2);
      const second = await db.entities.listEntityIdsAfter('default', {}, first.at(-1)!, 2);
      const rest = await db.entities.listEntityIdsAfter('default', {}, second.at(-1)!, 10);
      // In the database's own order, which may differ from JavaScript's
      const paged = [...first, ...second, ...rest];
      expect(paged.toSorted()).toEqual(ids.toSorted());
      expect([first.length, second.length, rest.length]).toEqual([2, 2, 1]);
      expect(
        await db.entities.listEntityIdsAfter('default', { family_id: 'none' }, null, 10)
      ).toEqual([]);
    });

    it('searches the root entities of a type with paging, filters and text', async () => {
      const { entityType, family } = await typeWithFamily();
      const other = await typeWithFamily('brand');
      const second = newFamily(entityType.id, {
        code: 'second',
        label: 'Second',
        is_default: false
      });
      await db.entities.createFamily(second);

      const attribute = {
        id: randomUUID(),
        workspace_id: 'default',
        code: 'name',
        label: 'Name',
        description: '',
        type: 'text' as const,
        config: {},
        localizable: false,
        scopable: false,
        key_attribute: false,
        overridable: false,
        sources: ['ui', 'rule:*', '*'],
        scope_kind: 'global' as const,
        scope_id: null,
        sort_order: 0,
        archived: false,
        created_at: now,
        updated_at: now
      };
      await db.attributes.createAttribute(attribute);
      // Key attributes name a record before other text values, whatever the attribute order
      const key = {
        ...attribute,
        id: randomUUID(),
        code: 'brand',
        label: 'Brand',
        sort_order: 9,
        key_attribute: true
      };
      await db.attributes.createAttribute(key);

      const at = (offset: number) => new Date(now.getTime() + offset);
      const shirt = newEntity(entityType.id, family.id, { created_at: at(0) });
      const trousers = newEntity(entityType.id, second.id, {
        created_at: at(1),
        status: 'active'
      });
      const variant = newEntity(entityType.id, family.id, {
        created_at: at(2),
        parent_id: shirt.id
      });
      const bare = newEntity(entityType.id, family.id, { created_at: at(3) });
      const brand = newEntity(other.entityType.id, other.family.id, {
        created_at: at(4)
      });
      for (const entity of [shirt, trousers, variant, bare, brand]) {
        await db.entities.createEntity(entity);
      }

      const setText = (
        entityId: string,
        value: unknown,
        state: 'active' | 'proposed' = 'active',
        attributeId = attribute.id
      ) =>
        db.values.upsertCandidate({
          workspace_id: 'default',
          entity_id: entityId,
          attribute_id: attributeId,
          locale: '',
          catalog: '',
          channel: '',
          source: 'ui',
          state,
          value,
          number: null,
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
        });
      await setText(shirt.id, 'Red Shirt');
      await setText(trousers.id, '100% wool_blend');
      await setText(trousers.id, 'Chinos', 'active', key.id);
      await setText(variant.id, 'Red Shirt, size M');
      await setText(bare.id, 'Proposed only', 'proposed');
      // What the value service does after a write
      for (const { id, parent_id } of [shirt, trousers, variant, bare]) {
        await db.values.replaceSearchValues(
          'default',
          id,
          parent_id ?? id,
          searchValuesOf(id, await db.values.listCandidates('default', [id]), () => ({}))
        );
      }
      await db.externalIdentifiers.add({
        workspace_id: 'default',
        system: 'erp',
        id: 'ITEM-4711',
        entity_id: bare.id,
        created_at: now
      });

      const search = (filter: FlatSearch = {}) =>
        db.entities.searchEntities(
          'default',
          flatSearch({
            entity_type_id: entityType.id,
            limit: 50,
            offset: 0,
            ...filter
          })
        );
      const ids = async (filter?: FlatSearch) =>
        (await search(filter)).items.map(item => item.entity.id);

      // Roots of the type only, in creation order, with family label and title
      const all = await search();
      expect(all.total).toBe(3);
      expect(all.items.map(item => [item.entity.id, item.family_label, item.title])).toEqual([
        [shirt.id, 'Default', 'Red Shirt'],
        [trousers.id, 'Second', 'Chinos'],
        [bare.id, 'Default', null]
      ]);

      // Paging; total ignores it
      const page = await search({ limit: 2, offset: 1 });
      expect(page.total).toBe(3);
      expect(page.items.map(item => item.entity.id)).toEqual([trousers.id, bare.id]);
      expect(await ids({ offset: 3 })).toEqual([]);
      expect((await search({ offset: 3 })).total).toBe(3);

      // Filters
      expect(await ids({ status: 'active' })).toEqual([trousers.id]);
      expect(await ids({ family_ids: [second.id] })).toEqual([trousers.id]);
      expect(await ids({ family_ids: [second.id, shirt.family_id] })).toEqual([
        shirt.id,
        trousers.id,
        bare.id
      ]);

      // Completeness: no row, or nothing required, counts as complete
      const scored = (id: string, filled: number, required: number) =>
        db.completeness.replaceForEntity('default', id, [
          { channel: 'web', locale: 'sv', required, filled, missing: [] }
        ]);
      await scored(shirt.id, 1, 2);
      await scored(trousers.id, 0, 0);
      const atMost = (max: number) =>
        ids({ completeness_channel: 'web', completeness_locale: 'sv', completeness_max: max });
      expect(await atMost(49)).toEqual([]);
      expect(await atMost(50)).toEqual([shirt.id]);
      expect(await atMost(99)).toEqual([shirt.id]);
      expect(await atMost(100)).toEqual([shirt.id, trousers.id, bare.id]);
      const atLeast = (min: number) =>
        ids({ completeness_channel: 'web', completeness_locale: 'sv', completeness_min: min });
      expect(await atLeast(50)).toEqual([shirt.id, trousers.id, bare.id]);
      expect(await atLeast(51)).toEqual([trousers.id, bare.id]);

      // Readiness: no row is neither, and nothing is asked without a channel and locale
      const found = (id: string, status: 'ready' | 'not_ready') =>
        db.readiness.replaceForRoot('default', id, [{ channel: 'web', locale: 'sv', status }]);
      await found(shirt.id, 'not_ready');
      await found(trousers.id, 'ready');
      const about = { readiness_channel: 'web', readiness_locale: 'sv' };
      expect(await ids({ ...about, readiness: 'ready' })).toEqual([trousers.id]);
      expect(await ids({ ...about, readiness: 'not_ready' })).toEqual([shirt.id]);
      expect(await ids({ ...about, readiness_locale: 'en', readiness: 'ready' })).toEqual([]);
      expect(await ids({ ...about, readiness_channel: 'app', readiness: 'ready' })).toEqual([]);
      expect(await ids({ readiness: 'ready' })).toHaveLength(3);

      // Text: values, ignoring case; identifiers; id; never proposed values or variants
      expect(await ids({ q: 'red SHIRT' })).toEqual([shirt.id]);
      expect(await ids({ q: 'item-47' })).toEqual([bare.id]);
      expect(await ids({ q: shirt.id.slice(0, 8) })).toEqual([shirt.id]);
      expect(await ids({ q: 'proposed' })).toEqual([]);
      expect(await ids({ q: 'size M' })).toEqual([]);
      expect((await search({ q: 'shirt', limit: 1 })).total).toBe(1);

      // Wildcards are literal
      expect(await ids({ q: '%' })).toEqual([trousers.id]);
      expect(await ids({ q: '_' })).toEqual([trousers.id]);
      expect(await ids({ q: '0% w' })).toEqual([trousers.id]);
      expect(await ids({ q: 'r_d' })).toEqual([]);

      // Reach: a value counts only when one entry covers all of it
      expect(await ids({ q: 'chinos', value_reach: [{ attributes: [key.id] }] })).toEqual([
        trousers.id
      ]);
      expect(await ids({ q: 'chinos', value_reach: [{ attributes: [attribute.id] }] })).toEqual([]);
      expect(
        await ids({
          q: 'chinos',
          value_reach: [{ attributes: [attribute.id] }, { attributes: [key.id] }]
        })
      ).toEqual([trousers.id]);
      expect(
        await ids({
          q: 'chinos',
          value_reach: [{ attributes: [attribute.id] }, { attributes: [key.id], catalogs: ['no'] }]
        })
      ).toEqual([]);
      expect(await ids({ q: 'chinos', value_reach: [] })).toEqual([]);
      const reached = await search({ value_reach: [{ attributes: [attribute.id] }] });
      expect(reached.items.map(item => item.title)).toEqual(['Red Shirt', '100% wool_blend', null]);

      // Every match at once, in id order
      const match = { entity_type_id: entityType.id };
      expect(await db.entities.searchEntityIds('default', flatSearch(match))).toEqual(
        [shirt.id, trousers.id, bare.id].sort()
      );
      expect(
        await db.entities.searchEntityIds('default', flatSearch({ ...match, q: 'red shirt' }))
      ).toEqual([shirt.id]);

      // Matching roots bring their variants, whatever the variants themselves match
      const under = (q: string) =>
        db.entities.listEntityIdsAfter(
          'default',
          { matching_roots: flatSearch({ ...match, q, status: 'draft' }) },
          null,
          10
        );
      expect(await under('red shirt')).toEqual([shirt.id, variant.id].sort());
      expect(await under('size M')).toEqual([]);

      // Quick search finds entities of every type and level, roots first among equal matches
      const quick = async (q: string, filter: Partial<QuickSearchFilter> = {}) =>
        (await db.entities.quickSearchEntities('default', { q, limit: 10, ...filter })).map(row => [
          row.id,
          row.root_id,
          row.title,
          row.match.kind
        ]);
      expect(await quick('red shirt')).toEqual([
        [shirt.id, shirt.id, 'Red Shirt', 'value'],
        [variant.id, shirt.id, 'Red Shirt', 'value']
      ]);
      expect(await quick('item-4711')).toEqual([[bare.id, bare.id, null, 'identifier']]);
      expect(await quick('proposed')).toEqual([]);
      expect(await quick('red shirt', { limit: 1 })).toHaveLength(1);
      expect(await quick('red shirt', { in_catalogs: ['no'] })).toEqual([]);

      // Held to a catalog: the root's membership covers the record and its variants
      await db.catalogs.createCatalog({
        workspace_id: 'default',
        code: 'outlet',
        label: 'Outlet',
        created_at: now
      });
      await db.catalogs.addToCatalog('default', shirt.id, 'outlet', now);
      const held = { in_catalogs: ['outlet'], value_reach: [{ catalogs: ['outlet'] }] };
      const inOutlet = await search(held);
      expect(inOutlet.total).toBe(1);
      expect(inOutlet.items.map(item => [item.entity.id, item.title])).toEqual([
        [shirt.id, 'Red Shirt']
      ]);
      expect(await ids({ ...held, q: 'red shirt' })).toEqual([shirt.id]);
      expect(await quick('red shirt', held)).toEqual([
        [shirt.id, shirt.id, 'Red Shirt', 'value'],
        [variant.id, shirt.id, 'Red Shirt', 'value']
      ]);
      expect(await quick('chinos', { value_reach: [] })).toEqual([]);

      // Another workspace sees nothing
      expect(
        (
          await db.entities.searchEntities(
            'other',
            flatSearch({
              entity_type_id: entityType.id,
              limit: 50,
              offset: 0
            })
          )
        ).total
      ).toBe(0);
    });

    it('rejects a family of another type and a parent of another type', async () => {
      const { entityType, family } = await typeWithFamily();
      const other = await typeWithFamily('brand');
      expect(
        await codeOf(db.entities.createEntity(newEntity(entityType.id, other.family.id)))
      ).toBe('foreign');

      const brand = newEntity(other.entityType.id, other.family.id);
      await db.entities.createEntity(brand);
      expect(
        await codeOf(
          db.entities.createEntity(newEntity(entityType.id, family.id, { parent_id: brand.id }))
        )
      ).toBe('foreign');
      expect(
        await codeOf(
          db.entities.createEntity(newEntity(entityType.id, family.id, { parent_id: randomUUID() }))
        )
      ).toBe('foreign');
    });

    it('rejects an unknown status', async () => {
      const { entityType, family } = await typeWithFamily();
      const entity = newEntity(entityType.id, family.id, {
        status: 'gone' as never
      });
      expect(await codeOf(db.entities.createEntity(entity))).toBe('check');
    });

    it('updates status and family, and only within the type', async () => {
      const { entityType, family } = await typeWithFamily();
      const second = newFamily(entityType.id, {
        code: 'shoes',
        is_default: false,
        sort_order: 1
      });
      await db.entities.createFamily(second);
      const other = await typeWithFamily('brand');
      const entity = newEntity(entityType.id, family.id);
      await db.entities.createEntity(entity);
      const later = new Date(now.getTime() + 1000);

      expect(
        await db.entities.updateEntity({
          id: entity.id,
          workspace_id: 'default',
          family_id: second.id,
          parent_id: null,
          axis_key: null,
          status: 'active',
          updated_at: later
        })
      ).toBe(true);
      expect(await db.entities.getEntity('default', entity.id)).toEqual({
        ...entity,
        family_id: second.id,
        status: 'active',
        updated_at: later
      });
      expect(
        await codeOf(
          db.entities.updateEntity({
            id: entity.id,
            workspace_id: 'default',
            family_id: other.family.id,
            parent_id: null,
            axis_key: null,
            status: 'active',
            updated_at: later
          })
        )
      ).toBe('foreign');
    });

    it('deletes an entity only while it has no children', async () => {
      const { entityType, family } = await typeWithFamily();
      const parent = newEntity(entityType.id, family.id);
      await db.entities.createEntity(parent);
      const child = newEntity(entityType.id, family.id, {
        parent_id: parent.id
      });
      await db.entities.createEntity(child);

      expect(
        await codeOf(db.core.transaction(tx => tx.entities.deleteEntity('default', parent.id)))
      ).toBe('foreign');
      expect(await db.entities.getEntity('default', parent.id)).not.toBeNull();

      expect(await db.core.transaction(tx => tx.entities.deleteEntity('default', child.id))).toBe(
        true
      );
      expect(await db.core.transaction(tx => tx.entities.deleteEntity('default', parent.id))).toBe(
        true
      );
      expect(await db.entities.getEntity('default', parent.id)).toBeNull();
      expect(await db.entities.deleteEntity('default', parent.id)).toBe(false);
    });

    it('deletes a family only while it has no entities', async () => {
      const { entityType } = await typeWithFamily();
      const second = newFamily(entityType.id, {
        code: 'shoes',
        is_default: false,
        sort_order: 1
      });
      await db.entities.createFamily(second);
      await db.entities.createEntity(newEntity(entityType.id, second.id));

      expect(
        await codeOf(db.core.transaction(tx => tx.entities.deleteFamily('default', second.id)))
      ).toBe('foreign');
      expect(await db.entities.getFamily('default', second.id)).not.toBeNull();

      const empty = newFamily(entityType.id, {
        code: 'bags',
        is_default: false,
        sort_order: 2
      });
      await db.entities.createFamily(empty);
      expect(await db.core.transaction(tx => tx.entities.deleteFamily('default', empty.id))).toBe(
        true
      );
      expect(await db.entities.deleteFamily('default', empty.id)).toBe(false);
    });
  });
}
