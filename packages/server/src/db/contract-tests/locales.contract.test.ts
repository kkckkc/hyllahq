import { NO_MAPPING_SETTINGS } from '@hyllahq/api-types/channelMappings';
import type { ChannelAttributeMapping } from '../../domain/locales/db/localesDatabase';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { fallbackChain } from '../../domain/locales/db/localesDatabase';
import type { DatabaseAdapter } from '../database';
import { DatabaseError } from '../databaseError';
import { databases } from './databases';

const now = new Date('2026-01-01T12:00:00.000Z');

const codeOf = async (promise: Promise<unknown>) => {
  try {
    await promise;
  } catch (error) {
    return error instanceof DatabaseError ? error.code : error;
  }
  return null;
};

const locale = (code: string, fallback_code: string | null = null) => ({
  workspace_id: 'default',
  code,
  label: code,
  fallback_code,
  enabled: true,
  review_translations: false,
  created_at: now
});

const attribute = (id: string, code: string) => ({
  id,
  workspace_id: 'default',
  code,
  label: code,
  description: '',
  type: 'text' as const,
  config: {},
  scope_kind: 'global' as const,
  scope_id: null,
  localizable: false,
  scopable: false,
  key_attribute: false,
  overridable: false,
  sources: ['ui'],
  sort_order: 0,
  archived: false,
  created_at: now,
  updated_at: now
});

for (const { driver, create, skip } of databases) {
  describe.skipIf(skip)(`locales and channels (${driver})`, () => {
    let db: DatabaseAdapter;
    let dispose: () => Promise<void>;

    beforeEach(async () => {
      ({ db, dispose } = await create());
    });

    afterEach(() => dispose());

    it('stores locales and follows their fallbacks', async () => {
      await db.locales.createLocale(locale('en'));
      await db.locales.createLocale(locale('sv-SE', 'en'));
      await db.locales.createLocale(locale('sv-FI', 'sv-SE'));

      expect(await db.locales.getLocale('default', 'sv-FI')).toEqual({
        ...locale('sv-FI', 'sv-SE'),
        is_model_language: false
      });
      expect(await db.locales.getLocale('default', 'de')).toBeNull();
      const all = await db.locales.listLocales('default');
      expect(all.map(l => l.code)).toEqual(['en', 'sv-FI', 'sv-SE']);
      expect(fallbackChain(all, 'sv-FI')).toEqual(['sv-SE', 'en']);
      expect(fallbackChain(all, 'en')).toEqual([]);
      expect(fallbackChain(all, 'de')).toEqual([]);
    });

    it('has one model language, the first locale until another is chosen', async () => {
      expect(await db.locales.getModelLanguage('default')).toBeNull();
      await db.locales.createLocale(locale('en'));
      await db.locales.createLocale(locale('sv-SE', 'en'));
      expect(await db.locales.getModelLanguage('default')).toBe('en');
      await db.attributes.createAttribute({
        ...attribute('a', 'name'),
        label: 'Name',
        labels: { 'sv-SE': 'Namn' }
      });
      await db.attributes.createAttribute({ ...attribute('b', 'size'), label: 'Size' });

      await db.locales.setModelLanguage('default', 'sv-SE');

      expect(await db.locales.getModelLanguage('default')).toBe('sv-SE');
      const names = async () =>
        (await db.attributes.listAttributes('default', false))
          .map(({ code, label, labels }) => ({ code, label, labels }))
          .sort((a, b) => a.code.localeCompare(b.code));
      expect(await names()).toEqual([
        { code: 'name', label: 'Namn', labels: { en: 'Name' } },
        { code: 'size', label: 'Size', labels: {} }
      ]);

      await db.locales.deleteModelLabels('default', 'en');
      expect((await names())[0]).toEqual({ code: 'name', label: 'Namn', labels: {} });
    });

    it('rejects duplicate codes and unknown fallbacks', async () => {
      await db.locales.createLocale(locale('en'));
      expect(await codeOf(db.locales.createLocale(locale('en')))).toBe('unique');
      expect(await codeOf(db.locales.createLocale(locale('sv-SE', 'missing')))).toBe('foreign');
    });

    it('updates and deletes locales', async () => {
      await db.locales.createLocale(locale('en'));
      await db.locales.createLocale(locale('sv-SE', 'en'));

      expect(
        await db.locales.updateLocale('default', 'sv-SE', {
          label: 'Swedish',
          fallback_code: null,
          enabled: true
        })
      ).toBe(true);
      expect(await db.locales.getLocale('default', 'sv-SE')).toEqual({
        ...locale('sv-SE'),
        label: 'Swedish',
        is_model_language: false
      });
      expect(
        await db.locales.updateLocale('default', 'de', {
          label: 'x',
          fallback_code: null,
          enabled: true
        })
      ).toBe(false);
      expect(
        await codeOf(
          db.locales.updateLocale('default', 'sv-SE', {
            label: 'x',
            fallback_code: 'missing',
            enabled: true
          })
        )
      ).toBe('foreign');

      // Review of translations is kept when an update leaves it out
      await db.locales.updateLocale('default', 'sv-SE', {
        label: 'Swedish',
        fallback_code: null,
        enabled: true,
        review_translations: true
      });
      await db.locales.updateLocale('default', 'sv-SE', {
        label: 'Svenska',
        fallback_code: null,
        enabled: true
      });
      expect(await db.locales.getLocale('default', 'sv-SE')).toMatchObject({
        label: 'Svenska',
        review_translations: true
      });

      expect(await db.locales.deleteLocale('default', 'sv-SE')).toBe(true);
      expect(await db.locales.deleteLocale('default', 'sv-SE')).toBe(false);
      expect((await db.locales.listLocales('default')).map(l => l.code)).toEqual(['en']);
    });

    it('knows when a locale is in use', async () => {
      await db.locales.createLocale(locale('en'));
      await db.locales.createLocale(locale('sv-SE', 'en'));
      await db.locales.createLocale(locale('de'));
      await db.locales.createChannel({
        workspace_id: 'default',
        code: 'web',
        label: 'Web',
        locale_codes: ['sv-SE'],
        catalog_code: null,
        category_trees: [],
        syndication_level: null,
        currency_codes: [],
        attribute_mappings: [],
        templates: [],
        created_at: now
      });

      expect(await db.locales.isLocaleInUse('default', 'en')).toBe(true); // a fallback
      expect(await db.locales.isLocaleInUse('default', 'sv-SE')).toBe(true); // a channel
      expect(await db.locales.isLocaleInUse('default', 'de')).toBe(false);
      expect(await codeOf(db.locales.deleteLocale('default', 'en'))).toBe('foreign');
      expect(await codeOf(db.locales.deleteLocale('default', 'sv-SE'))).toBe('foreign');
    });

    it('counts the values of records as use', async () => {
      await db.locales.createLocale(locale('en'));
      await db.locales.createLocale(locale('de'));
      for (const code of ['web', 'print']) {
        await db.locales.createChannel({
          workspace_id: 'default',
          code,
          label: code,
          locale_codes: [],
          catalog_code: null,
          category_trees: [],
          syndication_level: null,
          currency_codes: [],
          attribute_mappings: [],
          templates: [],
          created_at: now
        });
      }
      await db.attributes.createAttribute({
        ...attribute('a1', 'note'),
        localizable: true,
        scopable: true
      });
      const base = { workspace_id: 'default', created_at: now, updated_at: now };
      await db.entities.createEntityType({
        ...base,
        id: 't1',
        code: 'product',
        label: 'Product',
        plugin: null,
        sort_order: 0
      });
      await db.entities.createFamily({
        ...base,
        id: 'f1',
        entity_type_id: 't1',
        code: 'default',
        label: 'Default',
        is_default: true,
        sort_order: 0
      });
      await db.entities.createEntity({
        ...base,
        id: 'e1',
        entity_type_id: 't1',
        family_id: 'f1',
        parent_id: null,
        variant_definition_id: null,
        axis_key: null,
        status: 'draft'
      });
      const key = (localeCode: string, channel: string) => ({
        workspace_id: 'default',
        entity_id: 'e1',
        attribute_id: 'a1',
        locale: localeCode,
        catalog: '',
        channel,
        source: 'ui',
        state: 'active' as const
      });
      const setValue = (localeCode: string, channel: string) =>
        db.values.upsertCandidate({
          ...key(localeCode, channel),
          value: 'x',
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

      await setValue('', '');
      expect(await db.locales.isLocaleInUse('default', 'de')).toBe(false);
      expect(await db.locales.isChannelInUse('default', 'web')).toBe(false);

      await setValue('de', '');
      expect(await db.locales.isLocaleInUse('default', 'de')).toBe(true);
      expect(await db.locales.isLocaleInUse('default', 'en')).toBe(false);
      expect(await db.locales.isLocaleInUse('other', 'de')).toBe(false);
      expect(await db.locales.isChannelInUse('default', 'web')).toBe(false);

      await setValue('', 'web');
      expect(await db.locales.isChannelInUse('default', 'web')).toBe(true);
      expect(await db.locales.isChannelInUse('default', 'print')).toBe(false);
      expect(await db.locales.isChannelInUse('other', 'web')).toBe(false);

      await db.values.deleteCandidate(key('de', ''));
      await db.values.deleteCandidate(key('', 'web'));
      expect(await db.locales.isLocaleInUse('default', 'de')).toBe(false);
      expect(await db.locales.isChannelInUse('default', 'web')).toBe(false);
    });

    it('gives a channel the locales and currencies of the catalog it follows', async () => {
      for (const code of ['de', 'en', 'sv']) await db.locales.createLocale(locale(code));
      const market = {
        country: 'SE',
        size_system: 'EU' as const,
        locale_codes: ['en', 'sv'],
        currency_codes: ['EUR', 'SEK']
      };
      const catalog = { workspace_id: 'default', code: 'nordic', label: 'Nordic', created_at: now };
      await db.catalogs.createCatalog({ ...catalog, ...market });
      expect(await db.catalogs.getCatalog('default', 'nordic')).toEqual({
        ...catalog,
        ...market,
        criteria: null
      });
      expect(await db.locales.isLocaleInUse('default', 'sv')).toBe(true);
      expect(await db.locales.isLocaleInUse('default', 'de')).toBe(false);

      const channel = (code: string, from: 'catalog' | 'channel') => ({
        workspace_id: 'default',
        code,
        label: code,
        catalog_code: 'nordic',
        locale_codes: ['de'],
        locales_from: from,
        currency_codes: ['USD'],
        currencies_from: from,
        category_trees: [],
        syndication_level: null,
        attribute_mappings: [],
        templates: [],
        created_at: now
      });
      await db.locales.createChannel(channel('own', 'channel'));
      await db.locales.createChannel(channel('web', 'catalog'));
      const own = {
        locale_codes: ['de'],
        locales_from: 'channel',
        currency_codes: ['USD'],
        currencies_from: 'channel'
      };
      const followed = {
        locale_codes: ['en', 'sv'],
        locales_from: 'catalog',
        currency_codes: ['EUR', 'SEK'],
        currencies_from: 'catalog'
      };
      expect(await db.locales.listChannels('default')).toMatchObject([own, followed]);
      expect(await db.locales.getChannel('default', 'web')).toMatchObject(followed);

      const changed = { ...market, country: null, locale_codes: ['de'], currency_codes: [] };
      await db.catalogs.updateCatalog('default', 'nordic', {
        ...changed,
        label: 'Nordic',
        criteria: null
      });
      expect(await db.catalogs.getCatalog('default', 'nordic')).toMatchObject(changed);
      expect(await db.locales.listChannels('default')).toMatchObject([
        own,
        { ...followed, locale_codes: ['de'], currency_codes: [] }
      ]);

      // What it followed is not left behind when it gets its own
      const web = (await db.locales.getChannel('default', 'web'))!;
      await db.locales.updateChannel('default', 'web', {
        ...web,
        locale_codes: ['sv'],
        locales_from: 'channel'
      });
      expect(await db.locales.getChannel('default', 'web')).toMatchObject({
        locale_codes: ['sv'],
        locales_from: 'channel',
        currency_codes: [],
        currencies_from: 'catalog'
      });

      await db.locales.deleteChannel('default', 'web');
      await db.locales.deleteChannel('default', 'own');
      expect(await db.catalogs.deleteCatalog('default', 'nordic')).toBe(true);
      expect(await db.locales.isLocaleInUse('default', 'de')).toBe(false);
    });

    it('updates, checks and deletes channels', async () => {
      await db.locales.createLocale(locale('en'));
      await db.locales.createLocale(locale('sv-SE', 'en'));
      const channel = {
        workspace_id: 'default',
        code: 'web',
        label: 'Web',
        locale_codes: ['en'],
        catalog_code: null,
        category_trees: [],
        syndication_level: null,
        currency_codes: [],
        attribute_mappings: [],
        templates: [],
        content_generation: {
          tone: 'Friendly',
          title: { attribute: 'title', max_length: 100 },
          description: null,
          bullets: null
        },
        locales_from: 'channel' as const,
        currencies_from: 'channel' as const,
        created_at: now
      };
      await db.locales.createChannel(channel);

      expect(
        await db.core.transaction(tx =>
          tx.locales.updateChannel('default', 'web', {
            label: 'Web shop',
            locale_codes: ['sv-SE'],
            catalog_code: null,
            category_trees: [],
            syndication_level: 2,
            currency_codes: [],
            attribute_mappings: [],
            templates: []
          })
        )
      ).toBe(true);
      expect(await db.locales.getChannel('default', 'web')).toEqual({
        ...channel,
        label: 'Web shop',
        criteria: null,
        requires_category: false,
        paused: null,
        locale_codes: ['sv-SE'],
        catalog_code: null,
        category_trees: [],
        syndication_level: 2,
        currency_codes: [],
        attribute_mappings: [],
        templates: []
      });
      expect((await db.locales.listChannels('default'))[0]?.content_generation).toEqual(
        channel.content_generation
      );
      expect(
        await db.core.transaction(tx =>
          tx.locales.updateChannel('default', 'print', {
            label: 'x',
            locale_codes: [],
            catalog_code: null,
            category_trees: [],
            syndication_level: null,
            currency_codes: [],
            attribute_mappings: [],
            templates: []
          })
        )
      ).toBe(false);
      expect(
        await codeOf(
          db.core.transaction(tx =>
            tx.locales.updateChannel('default', 'web', {
              label: 'x',
              locale_codes: ['de'],
              catalog_code: null,
              category_trees: [],
              syndication_level: null,
              currency_codes: [],
              attribute_mappings: [],
              templates: []
            })
          )
        )
      ).toBe('foreign');
      expect((await db.locales.getChannel('default', 'web'))?.locale_codes).toEqual(['sv-SE']);

      expect(await db.locales.isChannelInUse('default', 'web')).toBe(false);
      expect(await db.core.transaction(tx => tx.locales.deleteChannel('default', 'web'))).toBe(
        true
      );
      expect(await db.core.transaction(tx => tx.locales.deleteChannel('default', 'web'))).toBe(
        false
      );
      expect(await db.locales.listChannels('default')).toEqual([]);
      expect(await db.locales.isLocaleInUse('default', 'sv-SE')).toBe(false);
    });

    it('stores currencies and attribute mappings of a channel', async () => {
      await db.attributes.createAttribute(attribute('a1', 'brand'));
      await db.attributes.createAttribute(attribute('a2', 'color'));
      const channel = {
        workspace_id: 'default',
        code: 'web',
        label: 'Web',
        locale_codes: [],
        catalog_code: null,
        category_trees: [],
        syndication_level: null,
        currency_codes: ['SEK', 'EUR'],
        attribute_mappings: [
          { ...NO_MAPPING_SETTINGS, attribute_id: 'a1', target_field: 'manufacturer' }
        ],
        templates: [],
        created_at: now
      };
      await db.locales.createChannel(channel);
      expect((await db.locales.getChannel('default', 'web'))?.currency_codes).toEqual([
        'EUR',
        'SEK'
      ]);
      expect((await db.locales.listChannels('default'))[0]?.attribute_mappings).toEqual(
        channel.attribute_mappings
      );

      const changes = {
        label: 'Web',
        locale_codes: [],
        catalog_code: null,
        category_trees: [],
        syndication_level: null,
        currency_codes: [],
        attribute_mappings: [
          {
            ...NO_MAPPING_SETTINGS,
            attribute_id: 'a1',
            target_field: 'maker',
            value_map: { Acme: 'ACME' },
            locale_value_maps: { sv: { Acme: 'Akme' } },
            passport_access: 'safety' as const
          },
          {
            ...NO_MAPPING_SETTINGS,
            attribute_id: 'a2',
            target_field: 'colour',
            unit: 'cm',
            decimals: 1
          }
        ],
        templates: [
          {
            target_field: 'terms',
            template: '{brand}',
            locale_templates: { sv: '{brand}' },
            limit: { max: 250, unit: 'bytes' as const }
          },
          { target_field: 'title', template: '{brand}', locale_templates: { sv: 'Av {brand}' } }
        ]
      };
      await db.core.transaction(tx => tx.locales.updateChannel('default', 'web', changes));
      const updated = await db.locales.getChannel('default', 'web');
      expect(updated?.currency_codes).toEqual([]);
      expect(updated?.attribute_mappings).toEqual([...changes.attribute_mappings].reverse());
      expect(updated?.templates).toEqual(changes.templates);
      expect((await db.locales.listChannels('default'))[0]?.templates).toEqual(changes.templates);

      // A field name serves one attribute, and the attribute must exist
      const mapped = (mappings: ChannelAttributeMapping[]) =>
        codeOf(
          db.core.transaction(tx =>
            tx.locales.updateChannel('default', 'web', { ...changes, attribute_mappings: mappings })
          )
        );
      expect(
        await mapped([
          { ...NO_MAPPING_SETTINGS, attribute_id: 'a1', target_field: 'x' },
          { ...NO_MAPPING_SETTINGS, attribute_id: 'a2', target_field: 'x' }
        ])
      ).toBe('unique');
      expect(
        await mapped([{ ...NO_MAPPING_SETTINGS, attribute_id: 'missing', target_field: 'x' }])
      ).toBe('foreign');

      expect(await db.core.transaction(tx => tx.locales.deleteChannel('default', 'web'))).toBe(
        true
      );
    });

    it('stores channels with their locales', async () => {
      await db.locales.createLocale(locale('en'));
      await db.locales.createLocale(locale('sv-SE', 'en'));
      await db.locales.createChannel({
        workspace_id: 'default',
        code: 'web',
        label: 'Web',
        locale_codes: ['sv-SE', 'en'],
        catalog_code: null,
        category_trees: [],
        syndication_level: null,
        currency_codes: [],
        attribute_mappings: [],
        templates: [],
        created_at: now
      });

      // Whether a category is required is kept when an update leaves it out
      const stored = (await db.locales.getChannel('default', 'web'))!;
      expect(stored.requires_category).toBe(false);
      await db.locales.updateChannel('default', 'web', { ...stored, requires_category: true });
      const { requires_category: _, ...without } = stored;
      await db.locales.updateChannel('default', 'web', without);
      expect((await db.locales.getChannel('default', 'web'))?.requires_category).toBe(true);
      expect((await db.locales.listChannels('default'))[0]?.requires_category).toBe(true);

      const channel = await db.locales.getChannel('default', 'web');
      expect(channel?.locale_codes).toEqual(['en', 'sv-SE']);
      expect((await db.locales.listChannels('default')).map(c => c.code)).toEqual(['web']);
      expect(await db.locales.getChannel('default', 'print')).toBeNull();
      expect(
        await codeOf(
          db.core.transaction(tx =>
            tx.locales.createChannel({
              workspace_id: 'default',
              code: 'print',
              label: 'Print',
              locale_codes: ['de'],
              catalog_code: null,
              category_trees: [],
              syndication_level: null,
              currency_codes: [],
              attribute_mappings: [],
              templates: [],
              created_at: now
            })
          )
        )
      ).toBe('foreign');
      expect(await db.locales.getChannel('default', 'print')).toBeNull();
    });
  });
}
