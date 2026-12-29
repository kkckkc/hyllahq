import { describe, expect, it } from 'vitest';
import { canonicalize, reconcile } from '../modelTransfer/diffModel';
import { additiveModel } from './additiveModel';
import { parsePublicationModel } from './db/workspacePublicationsDatabase';
import {
  assetRole,
  attribute,
  family,
  group,
  locale,
  model,
  relationType,
  type
} from './testing/modelFixture';

const option = (code: string, label = code) => ({ code, label, retired: false });
const colour = (...options: ReturnType<typeof option>[]) =>
  attribute('colour', ['basic'], 'select', { options });

const published = model({
  locales: [locale('en'), locale('sv', 'en')],
  attribute_groups: [group('basic'), group('extra')],
  attributes: [attribute('name', ['basic']), colour(option('red'), option('blue'))],
  entity_types: [type('product', ['basic', 'extra'])],
  families: [family('product', 'default')],
  variant_definitions: []
});
const empty = model({
  locales: [],
  attribute_groups: [],
  attributes: [],
  entity_types: [],
  families: [],
  variant_definitions: []
});
const find = <T extends { code: string }>(items: T[] | undefined, code: string) =>
  items?.find(item => item.code === code);

describe('additiveModel', () => {
  it('imports the captured roles of a legacy type that accepted every role', () => {
    const stored = JSON.stringify({
      ...published,
      asset_roles: [assetRole('main'), assetRole('gallery')],
      entity_types: [
        { ...published.entity_types![0], asset_roles: null },
        { ...type('brand'), asset_roles: [] },
        { ...type('material'), asset_roles: [{ role: 'gallery', kinds: ['image'] }] }
      ]
    });
    const legacy = parsePublicationModel(stored);
    const { document } = additiveModel(empty, legacy, null);
    const { document: reconciled } = reconcile(empty, canonicalize(document), false);
    expect(find(reconciled.entity_types, 'product')?.asset_roles).toEqual([
      { role: 'gallery', kinds: null },
      { role: 'main', kinds: null }
    ]);
    expect(find(reconciled.entity_types, 'brand')?.asset_roles).toEqual([]);
    expect(find(reconciled.entity_types, 'material')?.asset_roles).toEqual([
      { role: 'gallery', kinds: ['image'] }
    ]);
  });

  it('adds everything to an empty workspace', () => {
    const { document, changed } = additiveModel(empty, published, null);
    expect(changed).toBe(true);
    expect(document).toEqual(published);
  });

  it('names what it adds in the model language here, and leaves the names here alone', () => {
    const upstream = model({
      ...published,
      locales: [
        { ...locale('en'), is_model_language: true },
        { ...locale('sv', 'en'), is_model_language: false }
      ],
      attribute_groups: [
        { ...group('basic'), label: 'Basics', labels: { sv: 'Grunder' } },
        { ...group('extra'), label: 'Extra', labels: { sv: 'Tillägg', de: 'Zusatz' } }
      ]
    });
    const here = model({
      ...empty,
      locales: [{ ...locale('sv'), is_model_language: true }],
      attribute_groups: [{ ...group('basic'), label: 'Bas', labels: {} }]
    });
    const { document } = additiveModel(here, upstream, null);
    expect(find(document.attribute_groups, 'basic')).toMatchObject({ label: 'Bas', labels: {} });
    expect(find(document.attribute_groups, 'extra')).toMatchObject({
      label: 'Tillägg',
      labels: { en: 'Extra' }
    });
    expect(document.locales?.filter(item => item.is_model_language).map(item => item.code)).toEqual(
      ['sv']
    );
  });

  it('changes nothing when all is there', () => {
    expect(additiveModel(published, published, null)).toEqual({
      document: published,
      changed: false,
      mismatched: []
    });
  });

  it('takes whether a new type can be categorized, and leaves it for one that is here', () => {
    const theirs = model({
      ...published,
      entity_types: [{ ...type('product', ['basic', 'extra']), can_be_categorized: true }]
    });
    const settingIn = (current: typeof empty) =>
      find(additiveModel(current, theirs, null).document.entity_types, 'product')
        ?.can_be_categorized;
    expect(settingIn(empty)).toBe(true);
    const mine = { ...type('product', ['basic', 'extra']), can_be_categorized: false };
    expect(settingIn(model({ ...published, entity_types: [mine] }))).toBe(false);
  });

  it('keeps what is here and only extends it', () => {
    const mine = model({
      ...published,
      attributes: [
        { ...attribute('name', ['basic']), label: 'Local', sources: ['upstream:hq', 'ui'] },
        colour(option('green'), option('red', 'Rouge')),
        attribute('own', ['basic'])
      ],
      entity_types: [type('product', ['basic'])]
    });
    const { document } = additiveModel(mine, published, null);
    expect(find(document.attributes, 'name')).toEqual(mine.attributes![0]);
    expect(find(document.attributes, 'colour')?.config).toEqual({
      options: [option('green'), option('red', 'Rouge'), option('blue')]
    });
    expect(find(document.attributes, 'own')).toBeDefined();
    expect(document.entity_types?.[0]?.base_groups).toEqual(['basic', 'extra']);
  });

  it('adds identifier types and keeps those here', () => {
    const erp = { code: 'erp', label: 'ERP', format: 'text' as const };
    const gtin = { code: 'gtin', label: 'GTIN', format: 'gtin' as const };
    const withTypes = (identifier_types: (typeof erp | typeof gtin)[]) =>
      model({
        ...published,
        entity_types: [{ ...type('product', ['basic', 'extra']), identifier_types }]
      });
    const mine = withTypes([{ ...erp, label: 'Local' }]);
    const theirs = withTypes([erp, gtin]);
    expect(additiveModel(mine, theirs, null).document.entity_types![0]!.identifier_types).toEqual([
      { ...erp, label: 'Local' },
      gtin
    ]);
    expect(additiveModel(mine, theirs, theirs).changed).toBe(false);
  });

  it('adds nothing to the type of a plugin, its families or their variants', () => {
    const ofPlugin = { ...type('product', ['basic']), plugin: 'dpp' };
    const mine = model({ ...published, entity_types: [ofPlugin] });
    const theirs = model({
      ...published,
      entity_types: [
        {
          ...ofPlugin,
          base_groups: ['basic', 'extra'],
          identifier_types: [{ code: 'erp', label: 'ERP', format: 'text' }]
        }
      ],
      families: [family('product', 'default', ['extra']), family('product', 'small')],
      variant_definitions: [
        {
          entity_type: 'product',
          family: 'default',
          code: 'colours',
          label: 'Colours',
          levels: [{ axes: ['colour'], attributes: [] }]
        }
      ]
    });
    expect(additiveModel(mine, theirs, null).changed).toBe(false);
  });

  it('takes the primary identifier of a new type only when the attribute here can identify records', () => {
    const sku = (config: Record<string, unknown>) => ({
      ...attribute('sku', ['basic'], 'text', config),
      localizable: false
    });
    const primary_identifier = { kind: 'attribute' as const, attribute: 'sku' };
    const theirs = model({
      ...published,
      attributes: [sku({ unique: true })],
      entity_types: [{ ...type('product', ['basic']), primary_identifier }]
    });
    const added = (mine: typeof published) =>
      additiveModel(mine, theirs, null).document.entity_types![0]!.primary_identifier;
    expect(added(empty)).toEqual(primary_identifier);
    expect(added(model({ ...empty, attributes: [sku({})] }))).toBeNull();
    // A type that is here keeps its own choice
    const mine = model({ ...theirs, entity_types: [type('product', ['basic'])] });
    expect(added(mine)).toBeUndefined();
  });

  it('takes the title attribute of a new type only when the attribute here can name records', () => {
    const theirs = model({
      ...published,
      attributes: [attribute('name', ['basic'], 'text', {})],
      entity_types: [{ ...type('product', ['basic']), title_attribute: 'name' }]
    });
    const added = (mine: typeof published) =>
      additiveModel(mine, theirs, null).document.entity_types![0]!.title_attribute;
    expect(added(empty)).toBe('name');
    const archived = { ...attribute('name', ['basic'], 'text', {}), archived: true };
    expect(added(model({ ...empty, attributes: [archived] }))).toBeNull();
    // A type that is here keeps its own choice
    const mine = model({ ...theirs, entity_types: [type('product', ['basic'])] });
    expect(added(mine)).toBeUndefined();
  });

  it('does not bring back what was removed here since the last version', () => {
    const mine = model({
      ...published,
      locales: [locale('en')],
      attribute_groups: [group('basic')],
      entity_types: [type('product', ['basic'])]
    });
    expect(additiveModel(mine, published, published).changed).toBe(false);
    expect(additiveModel(mine, published, null).changed).toBe(true);
  });

  it('adds languages with their approval setting and keeps the setting of those here', () => {
    const theirs = model({
      ...published,
      locales: [
        { ...locale('en'), review_translations: true },
        { ...locale('sv', 'en'), review_translations: true }
      ]
    });
    const mine = model({
      ...published,
      locales: [{ ...locale('en'), review_translations: false }]
    });
    const { document } = additiveModel(mine, theirs, null);
    expect(find(document.locales, 'en')?.review_translations).toBe(false);
    expect(find(document.locales, 'sv')?.review_translations).toBe(true);
  });

  it('adds asset roles that are missing and leaves the others as they are', () => {
    const theirs = model({
      ...published,
      asset_roles: [assetRole('hero', 'gallery'), assetRole('gallery')]
    });
    const mine = model({
      ...published,
      asset_roles: [{ ...assetRole('gallery'), label: 'Local' }]
    });
    const { document, changed } = additiveModel(mine, theirs, null);
    expect(changed).toBe(true);
    expect(document.asset_roles).toEqual([mine.asset_roles![0], assetRole('hero', 'gallery')]);
    // Removed here since the last version
    expect(additiveModel(mine, theirs, theirs).changed).toBe(false);
  });

  it('adds roles to a type that names its roles, without widening or limiting what it chose', () => {
    const accepting = (asset_roles: ReturnType<typeof type>['asset_roles']) =>
      model({
        asset_roles: [assetRole('main'), assetRole('gallery')],
        entity_types: [{ ...type('product'), asset_roles }]
      });
    const rolesAfter = (...models: Parameters<typeof additiveModel>) =>
      additiveModel(...models).document.entity_types![0]!.asset_roles;
    const main = { role: 'main', kinds: null };
    const gallery = { role: 'gallery', kinds: null };

    expect(rolesAfter(accepting([main]), accepting([main, gallery]), null)).toEqual([
      main,
      gallery
    ]);
    // Removed here since the last version, or accepted upstream all along
    const both = accepting([main, gallery]);
    expect(rolesAfter(accepting([main]), both, both)).toEqual([main]);
    expect(rolesAfter(accepting([main]), both, accepting(undefined))).toEqual([main]);
    expect(rolesAfter(accepting(undefined), both, null)).toBeUndefined();
    expect(rolesAfter(accepting([main]), accepting(undefined), null)).toEqual([main]);
    // A new type, with a kind that the role does not take here
    expect(
      rolesAfter(
        model({ asset_roles: [assetRole('main')], entity_types: [] }),
        accepting([{ role: 'main', kinds: ['video'] }, gallery]),
        null
      )
    ).toEqual([gallery]);
  });

  it('adds relation types that are missing and leaves the others as they are', () => {
    const theirs = model({
      ...published,
      relation_types: [
        relationType('goes_with'),
        relationType('part_of', ['product', 'gone'], ['product']),
        relationType('made_of', ['gone'])
      ]
    });
    const mine = model({
      ...published,
      relation_types: [{ ...relationType('goes_with'), label: 'Local' }]
    });
    const { document, changed } = additiveModel(mine, theirs, null);
    expect(changed).toBe(true);
    // One whose types are not here would allow every type, so it is not added
    expect(document.relation_types).toEqual([
      mine.relation_types![0],
      relationType('part_of', ['product'], ['product'])
    ]);
    // Removed here since the last version
    expect(additiveModel(mine, theirs, theirs).changed).toBe(false);
  });

  it('drops references to what is not here', () => {
    const previous = model({ locales: [locale('en')], attribute_groups: [group('basic')] });
    const { document } = additiveModel(empty, published, previous);
    expect(find(document.locales, 'sv')?.fallback_code).toBeNull();
    expect(find(document.attributes, 'name')?.groups).toEqual([]);
    expect(document.entity_types?.[0]?.base_groups).toEqual(['extra']);
  });

  it('leaves an attribute of another type alone and names it', () => {
    const mine = model({
      ...published,
      attributes: [attribute('name', ['basic'], 'number'), colour()]
    });
    const { document, mismatched } = additiveModel(mine, published, null);
    expect(mismatched).toEqual(['name']);
    expect(find(document.attributes, 'name')?.type).toBe('number');
  });

  it('hides what upstream hides of the attributes a type gains, and leaves the others', () => {
    const hiding = (hidden_attributes: string[], base = published) => ({
      ...base,
      entity_types: [{ ...type('product', ['basic', 'extra']), hidden_attributes }]
    });
    const hidden = (result: { document: ReturnType<typeof model> }) =>
      find(result.document.entity_types, 'product')?.hidden_attributes ?? [];
    expect(hidden(additiveModel(empty, hiding(['name']), null))).toEqual(['name']);
    // Records here may use it already, or it was shown here on purpose
    expect(hidden(additiveModel(published, hiding(['name']), null))).toEqual([]);
    expect(hidden(additiveModel(hiding(['name']), hiding([]), null))).toEqual(['name']);

    const wider = {
      ...published,
      attributes: [...published.attributes!, attribute('weight', ['extra'])]
    };
    expect(hidden(additiveModel(hiding(['name']), hiding(['weight'], wider), null))).toEqual([
      'name',
      'weight'
    ]);
  });

  it('hides in families what upstream does, unless the type here needs it', () => {
    const hiding = (code: string, ...hidden_attributes: string[]) => ({
      ...family('product', code),
      hidden_attributes
    });
    const hidden = (current: ReturnType<typeof model>, incoming: ReturnType<typeof model>) =>
      Object.fromEntries(
        additiveModel(current, incoming, null).document.families!.map(item => [
          item.code,
          item.hidden_attributes ?? []
        ])
      );
    const incoming = {
      ...published,
      attributes: [...published.attributes!, attribute('weight', ['extra'])],
      families: [hiding('default', 'name', 'weight'), hiding('small', 'name', 'colour')]
    };
    expect(hidden(empty, incoming)).toEqual({
      default: ['name', 'weight'],
      small: ['name', 'colour']
    });
    // The default family has the name already, so records here may use it
    expect(hidden(published, incoming)).toEqual({ default: ['weight'], small: ['name', 'colour'] });
    const needing = {
      ...published,
      entity_types: [
        {
          ...type('product', ['basic', 'extra']),
          title_attribute: 'name',
          requirements: [{ channel: 'web', attribute: 'colour' }]
        }
      ]
    };
    expect(hidden(needing, incoming)).toEqual({ default: ['weight'], small: [] });
  });

  it('does not add variant levels along an attribute that is hidden here', () => {
    const definition = {
      entity_type: 'product',
      family: 'default',
      code: 'colours',
      label: 'Colours',
      levels: [{ axes: ['colour'], attributes: ['name'] }]
    };
    const mine = (code: string) => ({
      ...published,
      entity_types: [{ ...type('product', ['basic', 'extra']), hidden_attributes: [code] }]
    });
    const added = (code: string) =>
      additiveModel(mine(code), { ...published, variant_definitions: [definition] }, null).document
        .variant_definitions;
    expect(added('colour')).toEqual([]);
    expect(added('name')).toEqual([
      { ...definition, levels: [{ axes: ['colour'], attributes: [] }] }
    ]);
    const inFamily = {
      ...published,
      families: [{ ...family('product', 'default'), hidden_attributes: ['colour'] }]
    };
    expect(
      additiveModel(inFamily, { ...published, variant_definitions: [definition] }, null).document
        .variant_definitions
    ).toEqual([]);
  });
});
