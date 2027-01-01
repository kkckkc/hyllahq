import type { DeliveryTemplateColumn } from '@hyllahq/api-types/deliveriesContract';
import { describe, expect, it } from 'vitest';
import type { SentAsset } from '../channels/exportAssets';
import { assetsValue } from './assetValues';
import { buildChangesFile, buildDeliveryFile, buildRollbackFile } from './deliveryOutput';

const app = 'https://pim.example';
const at = new Date('2026-03-04T05:06:07Z');
const image = (id: string, role: string, order: number, more: Partial<SentAsset> = {}) => ({
  id,
  kind: 'image' as const,
  role,
  order,
  name: `${id}.jpg`,
  renditions: [
    { code: 'web', url: `/${id}-web.jpg`, width: 20, height: 10 },
    { code: 'thumb', url: `/${id}-thumb.jpg`, width: 2, height: 1 }
  ],
  ...more
});
const assets: SentAsset[] = [
  image('front', 'main', 1, { alt: 'A | chair' }),
  image('side', 'gallery', 1),
  image('back', 'gallery', 2, { alt: 'Back' }),
  { id: 'doc', kind: 'document', role: 'manual', order: 1, name: 'a|b.pdf' }
];
const row = { entity_id: 'a', level: 0, values: { asset_main: 'taken' }, assets };
const bare = { entity_id: 'b', level: 0, values: {}, assets: [] };
const feed = (publicAppUrl?: string) => ({
  locale: '',
  title: '',
  ...(publicAppUrl && { publicAppUrl })
});
const textOf = (file: { bytes: Buffer }) => file.bytes.toString('utf8').replace('\uFEFF', '');

describe('assets in files', () => {
  it('lists them in JSON, with URLs only where these can be fetched', () => {
    const sent = (url?: string) =>
      JSON.parse(textOf(buildDeliveryFile([row, bare], 'json', 'web', at, null, feed(url))));
    const [first, second] = sent(app);
    expect(first.assets[0]).toEqual({
      ...assets[0],
      renditions: [
        { code: 'web', url: `${app}/front-web.jpg`, width: 20, height: 10 },
        { code: 'thumb', url: `${app}/front-thumb.jpg`, width: 2, height: 1 }
      ]
    });
    expect(first.assets[3]).toEqual(assets[3]);
    expect(second.assets).toEqual([]);
    expect(sent()[0].assets[0]).not.toHaveProperty('renditions');
  });

  it('has columns for each role in CSV, which give way to the fields', () => {
    const header =
      'asset_main,asset_gallery,asset_gallery_alt,asset_main_2,asset_main_alt,asset_manual';
    const cells = [
      'taken',
      `${app}/side-web.jpg | ${app}/back-web.jpg`,
      '" | Back"',
      `${app}/front-web.jpg`,
      'A \\| chair',
      'a\\|b.pdf'
    ].join(',');
    expect(textOf(buildDeliveryFile([row, bare], 'csv', 'web', at, null, feed(app)))).toBe(
      `entity_id,level,${header}\r\na,0,${cells}\r\nb,0,,,,,,\r\n`
    );
    const changes = buildChangesFile([row], [{ entity_id: 'c', redirect_url: null }], {
      type: 'changes',
      format: 'csv',
      deliveryId: 'run',
      at,
      publicAppUrl: app
    });
    expect(textOf(changes)).toBe(
      `delivery,operation,entity_id,redirect_url,level,${header}\r\n` +
        `changes,upsert,a,,0,${cells}\r\nchanges,unpublish,c,,,,,,,,\r\n`
    );
  });

  it('gives a column the assets, the number and the part that it asks for', () => {
    expect(assetsValue({ role: 'main', first: true, part: 'id' }, assets, 'json')).toBe('front');
    expect(assetsValue({ role: 'main', first: true }, assets, 'json')).toBe(assets[0]);
    expect(assetsValue({ role: 'main', first: true, part: 'alt' }, assets, 'csv')).toBe(
      'A | chair'
    );
    const thumbs = { role: 'gallery', part: 'url' as const, rendition: 'thumb' };
    expect(assetsValue(thumbs, assets, 'json')).toEqual(['/side-thumb.jpg', '/back-thumb.jpg']);
    expect(assetsValue({ ...thumbs, rendition: 'gone' }, assets, 'json')).toBeUndefined();
    expect(assetsValue({ role: 'gallery', part: 'alt' }, assets, 'json')).toEqual([null, 'Back']);
    expect(assetsValue({ kind: 'document' }, assets, 'csv')).toBe('a\\|b.pdf');
    expect(assetsValue({ role: 'none' }, assets, 'json')).toBeUndefined();
    expect(assetsValue({}, undefined, 'json')).toBeUndefined();
  });

  it('puts them back in a rollback, for a target that is sent them', () => {
    const operation = {
      product_id: 'a',
      entity_id: 'a',
      operation: 'restore' as const,
      level: 0,
      values: { name: 'Chair' },
      extras: { assets: [assets[3]!] }
    };
    const build = (
      format: 'json' | 'csv',
      listsAssets: boolean,
      template: DeliveryTemplateColumn[] | null = null
    ) =>
      textOf(
        buildRollbackFile(
          [operation],
          format,
          'run',
          'release',
          template,
          undefined,
          app,
          listsAssets
        )
      );
    expect(JSON.parse(build('json', true)).operations[0].assets).toEqual([assets[3]]);
    expect(build('json', false)).not.toContain('assets');
    expect(build('csv', true)).toContain('values_json,assets_json');
    expect(build('csv', false)).not.toContain('assets_json');
    const shaped = build('json', true, [
      { name: 'manual', source: { type: 'assets', role: 'manual', first: true, part: 'name' } }
    ]);
    expect(JSON.parse(shaped).operations[0]).toEqual({
      operation: 'restore',
      entity_id: 'a',
      level: 0,
      values: { manual: 'a|b.pdf' }
    });
  });
});
