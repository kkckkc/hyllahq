import { type AttributeType, attributeConfigSchemas } from '@hyllahq/api-types/attributesContract';
import { ACCESS_LEVEL_POINTS } from '@hyllahq/api-types/passportAccess';
import { type BatteryCategory, BATTERY_CATEGORIES } from '@hyllahq/api-types/passportContract';
import type { ModelDocument } from '@hyllahq/api-types/modelTransferContract';
import { describe, expect, it } from 'vitest';
import { attributeCodeOf, BATTERY_ATTRIBUTES } from './batteryTemplate';
import { compileBatteryPassport } from './compileBatteryPassport';

const workspace = (change: Partial<ModelDocument> = {}): ModelDocument => ({
  format: 'hyllahq.model',
  version: 1,
  attribute_groups: [],
  attributes: [],
  entity_types: [
    {
      code: 'product',
      label: 'Product',
      sort_order: 0,
      plugin: null,
      base_groups: [],
      requirements: []
    }
  ],
  families: [],
  channels: [],
  ...change
});

const compile = (
  current: ModelDocument,
  categories: BatteryCategory[] = ['ev'],
  code = 'dpp',
  gtin: string | null = null,
  restricted = false
) =>
  compileBatteryPassport(current, {
    entity_type: 'product',
    categories,
    channel: { code, label: 'Batteries', catalog_code: null, locale_codes: ['en'] },
    gtin_attribute: gtin,
    include_restricted: restricted
  });

const plainText = (code: string): NonNullable<ModelDocument['attributes']>[number] => ({
  code,
  label: code,
  description: '',
  type: 'text',
  config: {},
  scope: { kind: 'global' },
  localizable: false,
  scopable: false,
  key_attribute: false,
  overridable: false,
  sources: null,
  sort_order: 0,
  archived: false,
  groups: []
});

const requiredOf = (document: ModelDocument, code: string) =>
  document.families!.find(family => family.code === code)!.requirements.map(r => r.attribute);

describe('the battery attributes', () => {
  it('cover every point of Annex XIII, and restrict all but point 1', () => {
    expect([...new Set(BATTERY_ATTRIBUTES.map(attribute => attribute.point))].sort()).toEqual([
      ...[...'abcdefghijklmnopqrs'].map(letter => `1(${letter})`),
      '2(a)',
      '2(b)',
      '2(c)',
      '2(d)',
      '3',
      '4'
    ]);
    for (const { point, access } of BATTERY_ATTRIBUTES) {
      expect(access === undefined ? '1' : ACCESS_LEVEL_POINTS[access]).toBe(
        access === undefined ? point[0] : point
      );
    }
  });

  it('have valid settings and a code of their own', () => {
    for (const { type, config } of BATTERY_ATTRIBUTES) {
      const schema = attributeConfigSchemas[type as Exclude<AttributeType, `${string}.${string}`>];
      expect(schema.safeParse(config).success).toBe(true);
    }
    const codes = BATTERY_ATTRIBUTES.map(attributeCodeOf);
    expect(new Set(codes).size).toBe(codes.length);
  });
});

describe('compileBatteryPassport', () => {
  it('requires of each category what applies to it', () => {
    const { document, problems } = compile(workspace(), [...BATTERY_CATEGORIES]);
    expect(problems).toEqual([]);
    expect(requiredOf(document, 'battery_ev')).toContain('battery_exhaustion_threshold');
    for (const code of ['battery_lmt', 'battery_industrial']) {
      expect(requiredOf(document, code)).not.toContain('battery_exhaustion_threshold');
      expect(requiredOf(document, code)).toContain('battery_rated_capacity');
      expect(document.families!.find(family => family.code === code)!.groups).toEqual([
        'battery_passport'
      ]);
    }
    for (const code of ['battery_ev', 'battery_lmt', 'battery_industrial']) {
      for (const later of ['carbon_footprint', 'due_diligence_report', 'recycled_content']) {
        expect(requiredOf(document, code)).not.toContain(`battery_${later}`);
      }
    }
  });

  it('leaves out what none of the chosen categories has', () => {
    const { document } = compile(workspace(), ['lmt']);
    const codes = document.attributes!.map(attribute => attribute.code);
    expect(codes).not.toContain('battery_exhaustion_threshold');
    expect(document.attribute_groups!.map(group => group.code)).toEqual([
      'battery_passport',
      'battery_passport_item'
    ]);
    expect(document.channels![0]!.mappings.map(mapping => mapping.attribute)).toEqual(codes);
  });

  it('lets a battery have its own date and place, and does not ask the model for the date', () => {
    const { document } = compile(workspace());
    const items = document.attributes!.filter(({ groups }) =>
      groups.includes('battery_passport_item')
    );
    expect(items.map(({ code }) => code)).toEqual([
      'battery_place_of_manufacture',
      'battery_country_of_manufacture',
      'battery_date_of_manufacture'
    ]);
    expect(items.every(({ groups }) => groups.includes('battery_passport'))).toBe(true);
    expect(requiredOf(document, 'battery_ev')).not.toContain('battery_date_of_manufacture');
  });

  it('adds the restricted data only when asked for, in a group of its own', () => {
    const { document: plain } = compile(workspace());
    expect(plain.channels![0]!.mappings.every(m => m.passport_access === 'public')).toBe(true);
    expect(plain.attributes!.some(a => a.code === 'battery_safety_measures')).toBe(false);

    const { document, problems } = compile(workspace(), ['ev'], 'dpp', null, true);
    expect(problems).toEqual([]);
    const levelOf = new Map(
      document.channels![0]!.mappings.map(m => [m.target_field, m.passport_access])
    );
    expect(levelOf.get('rated_capacity')).toBe('public');
    expect(levelOf.get('detailed_composition')).toBe('composition');
    expect(levelOf.get('state_of_health')).toBe('individual_battery');
    expect(document.attributes!.find(a => a.code === 'battery_safety_measures')!.groups).toEqual([
      'battery_passport_restricted'
    ]);
    expect(document.families![0]!.groups).toContain('battery_passport_restricted');
    expect(requiredOf(document, 'battery_ev')).toContain('battery_test_reports');
    expect(requiredOf(document, 'battery_ev')).not.toContain('battery_state_of_health');
  });

  it('uses what an earlier channel made, and keeps its requirements', () => {
    const first = compile(workspace()).document;
    const { document, problems } = compile({ ...workspace(), ...first }, ['ev', 'lmt'], 'dpp2');
    expect(problems).toEqual([]);
    expect(document.attributes).toEqual(first.attributes);
    const ev = document.families!.find(family => family.code === 'battery_ev')!;
    expect(new Set(ev.requirements.map(r => r.channel))).toEqual(new Set(['dpp', 'dpp2']));
  });

  it('gives the batteries the GTIN attribute and maps it', () => {
    const { document, problems } = compile(
      workspace({ attributes: [plainText('ean')] }),
      ['ev'],
      'dpp',
      'ean'
    );
    expect(problems).toEqual([]);
    expect(document.attributes!.find(a => a.code === 'ean')!.groups).toEqual(['battery_passport']);
    expect(document.channels![0]!.mappings).toContainEqual(
      expect.objectContaining({ attribute: 'ean', target_field: 'gtin' })
    );
  });

  it('refuses what is in the way', () => {
    const first = compile(workspace()).document;
    expect(compile({ ...workspace(), ...first }).problems).toMatchObject([
      { section: 'channels', key: 'dpp' }
    ]);
    const clashes = workspace({
      attributes: [
        plainText('battery_weight'),
        { ...plainText('battery_chemistry'), archived: true },
        { ...plainText('battery_marking'), localizable: true }
      ]
    });
    expect(compile(clashes).problems.map(problem => problem.key)).toEqual([
      'battery_weight',
      'battery_chemistry',
      'battery_marking'
    ]);
    expect(compile(workspace({ entity_types: [] })).problems).toMatchObject([
      { section: 'entity_types' }
    ]);
    expect(compile(workspace(), ['ev'], 'dpp', 'missing').problems).toMatchObject([
      { section: 'attributes', key: 'missing' }
    ]);
  });
});
