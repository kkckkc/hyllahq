import { describe, expect, it } from 'vitest';
import type { Channel } from './channelsContract';
import type { DeliveryTemplateColumn } from './deliveriesContract';
import { type Fill, requiredNames, type SetFormat } from './formatAttributes';
import { fillsOf, missingAttributes } from './formatSources';

const missing = (
  format: SetFormat,
  template: DeliveryTemplateColumn[] | null,
  fields: string[] = [],
  fills: Fill[] = ['record_id', 'main_image']
) => missingAttributes({ format, template, fields: new Set(fields), fills: new Set(fills) });
const text = (name: string, value: string): DeliveryTemplateColumn => ({
  name,
  source: { type: 'text', value }
});

describe('the required attributes without a source', () => {
  it('are those the channel has no field for, without a layout', () => {
    expect(missing('google_xml', null, ['title', 'link', 'price'])).toEqual([
      'description',
      'availability'
    ]);
    expect(missing('google_xml', null, ['title', 'link', 'price'], [])).toEqual([
      'id',
      'description',
      'image_link',
      'availability'
    ]);
  });

  it('are those a layout has no column for, whatever the channel has', () => {
    const template: DeliveryTemplateColumn[] = [
      { name: 'title', source: { type: 'automatic' } },
      { name: 'description', source: { type: 'field', field: 'gone' } },
      { name: 'link', source: { type: 'entity_id' } },
      text('availability', ' ')
    ];
    expect(missing('google_xml', template, ['title', 'price'])).toEqual([
      'description',
      'availability',
      'price'
    ]);
  });

  it('do not include one with a template, unless the channel has none of its fields', () => {
    const template = (text: string): DeliveryTemplateColumn[] =>
      requiredNames('google_xml').map(name => ({
        name,
        source: { type: 'template', template: name === 'title' ? text : 'x' }
      }));
    expect(missing('google_xml', template('{brand}[ {gone}]'), ['brand'])).toEqual([]);
    expect(missing('google_xml', template('New {gone}'), ['brand'])).toEqual(['title']);
    expect(missing('google_xml', template('{brand'), ['brand'])).toEqual([]);
  });

  it('do not include one that has its parts, or that only some products need', () => {
    const template = [
      ...['title', 'description', 'link', 'availability'].map(name => text(name, 'x')),
      text('price.amount', '1'),
      text('price.currency', 'SEK')
    ];
    expect(missing('google_xml', template)).toEqual([]);
  });

  it('take either way of giving a price', () => {
    const fields = ['supplier_aid', 'description_short', 'order_unit'];
    expect(missing('bmecat_xml', null, fields)).toEqual(['price']);
    expect(missing('bmecat_xml', null, [...fields, 'price'])).toEqual([]);
    expect(missing('bmecat_xml', null, [...fields, 'price_amount', 'price_currency'])).toEqual([]);
  });

  it('are not known before what is filled in is', () => {
    expect(
      missingAttributes({
        format: 'google_xml',
        template: null,
        fields: new Set(),
        fills: undefined
      })
    ).toBeUndefined();
  });
});

describe('what the channel fills in', () => {
  const channel = {
    category_trees: [
      { tree_code: 'shop', role: 'navigation' },
      { tree_code: 'own', role: 'classification' },
      { tree_code: 'products', role: 'classification' }
    ]
  } as Channel;
  const none = { public_images: false, renditions: [] };

  it('is the category of the taxonomy it classifies by', () => {
    const fills = fillsOf(channel, none, [
      { code: 'shop', source: 'gpc' },
      { code: 'own', source: null },
      { code: 'products', source: 'google' }
    ]);
    expect(fills.has('google_category')).toBe(true);
    expect(fills.has('channel_category')).toBe(true);
    expect(fills.has('gpc_brick')).toBe(false);
  });

  it('is its images once they have public links and a rendition', () => {
    const renditions = [{ code: 'large' }] as never;
    expect(fillsOf(channel, { public_images: true, renditions }, []).has('main_image')).toBe(true);
    expect(fillsOf(channel, { public_images: true, renditions: [] }, []).has('main_image')).toBe(
      false
    );
    expect(fillsOf(channel, { public_images: false, renditions }, []).has('main_image')).toBe(
      false
    );
  });
});
