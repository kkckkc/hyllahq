import type { DeliveryFormat, DeliveryTemplateColumn } from '@hyllahq/api-types/deliveriesContract';
import { describe, expect, it } from 'vitest';
import { textsForChannel } from '../channels/channelTransform';
import { keptFields } from '../releases/keptFields';
import { receivedRow } from '../releases/targetPlan';
import type { ExportedEntity } from '../variants/flattenExport';
import { filledTemplate } from './columnTemplate';
import { buildChangesFile, buildRollbackFile, buildUpdateFile } from './deliveryOutput';
import { checkDelivery, validateDelivery } from './deliveryValidation';
import { fastPathRules, planFastPath } from './fastPathPlan';
import { inCurrentNames, withRenamedFields } from './fieldRenames';
import { feedItem } from './googleFeed';

const column = (template: string, name = 'title'): DeliveryTemplateColumn => ({
  name,
  source: { type: 'template', template }
});
const row: ExportedEntity = {
  entity_id: 'a',
  level: 0,
  values: {
    brand: 'Acme',
    color: 'dark_red',
    'Item name': 'Mug',
    uses: ['home', 'office'],
    weight: { amount: 1.5, unit: 'kg' },
    price: [{ amount: '10', currency: 'SEK' }],
    parts: [{ name: 'lid', kind: 'top' }, { name: 'cup' }],
    supplier: '1',
    images: ['2', '3'],
    gone: '4'
  },
  links: {
    supplier: { id: '1', name: 'Oak Ltd', identifier: 'S1' },
    images: [{ id: '2', url: 'https://app/2.jpg' }, { id: '3' }],
    gone: { id: '4', hidden: true }
  },
  texts: { color: 'Dark red', uses: ['Home', 'Office'], parts: [{ kind: 'Top' }, {}] }
};
const fill = (template: string, limit?: { max: number; unit: 'characters' | 'bytes' }) =>
  filledTemplate({ type: 'template', template, limit }, row);

describe('a template of a column', () => {
  it('inserts labels, converted values and quoted fields', () => {
    expect(fill('{brand} {"Item name"}, {color}')).toBe('Acme Mug, Dark red');
    expect(fill('{weight} {price}')).toBe('1.5 kg 10 SEK');
  });

  it('reads items, cells and joins', () => {
    expect(fill('{uses[1]}: {uses}')).toBe('Office: Home, Office');
    expect(fill('{parts[0].kind} {parts[1].name}')).toBe('Top cup');
    expect(fill('{join(brand, uses, parts[*].name, "-")}')).toBe('Acme-Home-Office-lid-cup');
  });

  it('inserts what links read as, and never an id', () => {
    expect(fill('{supplier}')).toBe('Oak Ltd');
    expect(fill('{images}')).toBe('https://app/2.jpg');
    expect(fill('{brand}[ {images[1]}][ {gone}]')).toBe('Acme');
    expect(fill('{join(images, supplier, " ")}')).toBe('https://app/2.jpg Oak Ltd');
  });

  it('holds nothing without values, and is cut to its limit', () => {
    expect(fill('{nope}')).toBeUndefined();
    expect(fill('{constructor}')).toBeUndefined();
    expect(fill('{brand} {"Item name"}', { max: 6, unit: 'characters' })).toBe('Acme');
  });

  it('falls back to the sent value for rows that were stored without texts', () => {
    const { texts: _texts, ...old } = row;
    expect(filledTemplate({ type: 'template', template: '{color} {uses[0]}' }, old)).toBe(
      'dark_red home'
    );
  });
});

it('keeps only the texts that the sent values do not tell', () => {
  const select = { options: [{ code: 'red', label: 'Red' }] };
  const attribute = (code: string, type: string, config: unknown = {}) =>
    [code, { code, type, config }] as const;
  const mapping = {
    attribute_id: 'mapped',
    target_field: 'shade',
    unit: null,
    decimals: null,
    value_map: { red: 'Crimson' },
    locale_value_maps: {},
    passport_access: 'public' as const
  };
  const texts = textsForChannel(
    { name: 'Mug', color: 'red', mapped: 'red', many: ['red'], size: 3, html: '<p>Hi</p>' },
    { currency_codes: [], attribute_mappings: [mapping], templates: [] },
    new Map([
      attribute('name', 'text'),
      attribute('color', 'select', select),
      attribute('mapped', 'select', select),
      attribute('many', 'multi_select', select),
      attribute('size', 'number'),
      attribute('html', 'rich_text')
    ]),
    []
  );
  expect(texts).toEqual({ color: 'Red', many: ['Red'], html: 'Hi' });
});

describe('files with a templated column', () => {
  const columns = [column('{brand}[ {nope}]'), column('{nope}', 'empty')];

  it('leave it out when it holds nothing', () => {
    expect(feedItem(row, columns)).toMatchObject({ title: 'Acme' });
    const file = (format: 'json' | 'csv') =>
      buildChangesFile([row], [], {
        type: 'full',
        format,
        deliveryId: 'x',
        at: new Date(0),
        template: columns
      }).bytes.toString('utf8');
    expect(JSON.parse(file('json')).operations[0].record).toEqual({ title: 'Acme' });
    expect(file('csv')).toContain('full,upsert,a,,Acme,\r\n');
  });

  it('have it in rollbacks', () => {
    const { entity_id, level, values, links, texts } = row;
    const file = buildRollbackFile(
      [{ operation: 'restore', entity_id, level, values, extras: { links, texts } } as never],
      'json',
      'x',
      'r',
      [column('{color} {supplier}')]
    );
    expect(JSON.parse(file.bytes.toString('utf8')).operations[0].values).toEqual({
      title: 'Dark red Oak Ltd'
    });
  });
});

describe('updates of price and stock', () => {
  const fast = { fields: ['price'], key_fields: [] };
  const columns = [column('{brand} {price}'), column('{brand}', 'other'), column('{price}', 'p')];
  const changed = { ...row, values: { ...row.values, brand: 'New', price: 12 } };

  it('send the templates that read them, with the rest as the target holds it', () => {
    const file = buildUpdateFile(
      [changed],
      'json',
      'x',
      fast,
      columns,
      undefined,
      undefined,
      () => ({
        ...row,
        values: { ...row.values, price: 12 }
      })
    );
    expect(JSON.parse(file.bytes.toString('utf8')).operations[0].values).toEqual({
      title: 'Acme 12',
      p: '12'
    });
  });

  it('clear one that has nothing left', () => {
    const empty = { ...row, values: {} };
    const file = (format: 'json' | 'csv') =>
      buildUpdateFile([empty], format, 'x', fast, [column('{price}')]).bytes.toString('utf8');
    expect(JSON.parse(file('json')).operations[0].values).toEqual({ title: null });
    expect(file('csv')).toContain('update,a,\r\n');
  });

  it('check the rules of those columns', () => {
    const rule = (field: string) => ({ field, of: 'column' as const, required: true });
    expect(fastPathRules([rule('title'), rule('other')], fast, columns)).toEqual([rule('title')]);
  });

  it('go out for another label only where a template reads it', () => {
    const colors = { fields: ['color'], key_fields: [] };
    const held = [{ entity_id: 'a', row: { ...row, links: undefined, texts: { color: 'Red' } } }];
    const now = [{ ...row, links: undefined }];
    expect(planFastPath(now, held, colors)).toEqual([]);
    expect(planFastPath(now, held, colors, new Set(['color']))).toHaveLength(1);
  });
});

describe('a rule about a column', () => {
  const rules = (required: boolean, max_length?: number) => [
    { field: 'title', of: 'column' as const, required, type: 'string' as const, max_length }
  ];
  const codes = (template: string, max?: number) =>
    validateDelivery([row], rules(true, max), [column(template)]).rejections.map(
      ({ field, reason }) => `${field} ${reason.code}`
    );

  it('checks the text that is sent', () => {
    expect(codes('{brand}')).toEqual([]);
    expect(codes('{nope}')).toEqual(['title required']);
    expect(codes('{brand}', 3)).toEqual(['title max_length']);
  });
});

it('takes the path of a linked image for a web address', () => {
  const image = { ...row, links: { images: { id: '2', url: '/2.jpg' } } };
  const fieldsOf = (template: string) =>
    checkDelivery([image], {
      format: 'google_xml',
      validation_rules: [],
      output_template: [column(template, 'image_link')]
    })
      .rejections.filter(({ field }) => field === 'image_link')
      .map(({ reason }) => reason.code);
  expect(fieldsOf('{images}')).toEqual([]);
  expect(fieldsOf('{brand}')).toEqual(['format']);
});

describe('what a target receives', () => {
  const received = (format: DeliveryFormat, template: string, entity: ExportedEntity) =>
    receivedRow(
      {
        format,
        output_template: [column(template)],
        method: 'file' as const,
        assets: 'none',
        assets_folder: 'assets',
        fast_path: null,
        renamed_fields: null
      },
      entity
    );
  const relabelled = { ...row, texts: { ...row.texts, color: 'Wine' } };
  const renamed = { ...row, links: { ...row.links, supplier: { id: '1', name: 'Elm Ltd' } } };

  it.each(['json', 'csv', 'google_xml', 'google_merchant'] as const)(
    'differs in %s by labels and links that a template inserts only',
    format => {
      const same = (template: string, entity: ExportedEntity) =>
        expect(received(format, template, entity)).toEqual(received(format, template, row));
      const differs = (template: string, entity: ExportedEntity) =>
        expect(received(format, template, entity)).not.toEqual(received(format, template, row));
      same('{brand}', relabelled);
      same('{brand}', renamed);
      differs('{color}', relabelled);
      differs('{supplier}', renamed);
    }
  );
});

it('keeps the fields that the price of a feed is made of', () => {
  expect(
    keptFields({
      format: 'google_xml',
      fast_path: null,
      output_template: [column('{amount} {currency}', 'price'), column('{brand}')]
    })
  ).toEqual(['amount', 'currency']);
});

it('has templates, and the texts of stored rows, follow other names of fields', () => {
  const rule = { field: 'title', of: 'column' as const, required: true };
  const target = {
    output_template: [column('{color} {brand}')],
    validation_rules: [rule, { field: 'title', required: true }],
    amazon: null,
    fast_path: null,
    renamed_fields: null
  };
  const renames = new Map([
    ['color', 'Main color'],
    ['title', 'heading']
  ]);
  const now = withRenamedFields(target as never, renames, {
    attribute_mappings: [],
    templates: []
  });
  expect(now.output_template).toEqual([column('{"Main color"} {brand}')]);
  expect(now.validation_rules).toEqual([rule, { field: 'heading', required: true }]);
  expect(inCurrentNames(now)(row).texts).toMatchObject({ 'Main color': 'Dark red' });
});
