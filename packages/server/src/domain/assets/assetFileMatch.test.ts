import { describe, expect, it } from 'vitest';
import { matchFileName } from './assetFileMatch';

const roles = [
  { code: 'main_image', label: 'Main image' },
  { code: 'gallery', label: 'Gallery' },
  { code: 'size_chart', label: 'Size chart' }
];

const match = (name: string, records: string[] = ['SKU1', 'AB_12', 'X-7'], separator = '_') =>
  matchFileName(name, {
    separator,
    roles,
    defaultRole: 'gallery',
    findEntityId: async key => (records.includes(key) ? `id:${key}` : null)
  });

describe('matchFileName', () => {
  it('reads the identifier, role and number', async () => {
    expect(await match('SKU1_gallery-2.jpg')).toMatchObject({
      entityId: 'id:SKU1',
      roleCode: 'gallery',
      order: 2
    });
  });

  it('finds roles and identifiers that hold the separator', async () => {
    expect(await match('AB_12_main_image.jpg')).toMatchObject({
      entityId: 'id:AB_12',
      roleCode: 'main_image'
    });
    expect(await match('SKU1_Size Chart.pdf')).toMatchObject({ roleCode: 'size_chart' });
  });

  it('gives the default role to a name without one', async () => {
    expect(await match('X-7.jpg')).toMatchObject({ entityId: 'id:X-7', roleCode: 'gallery' });
    expect(await match('SKU1-3.jpg')).toMatchObject({ entityId: 'id:SKU1', order: 3 });
  });

  it('takes another separator', async () => {
    expect(await match('SKU1~gallery.jpg', ['SKU1'], '~')).toMatchObject({ status: 'matched' });
  });

  it('tells why a name does not match', async () => {
    expect(await match('SKU1_banner.jpg')).toEqual({
      status: 'unknown_role',
      identifier: 'SKU1',
      entityId: 'id:SKU1'
    });
    expect(await match('NOPE_gallery.jpg')).toEqual({
      status: 'unknown_record',
      identifier: 'NOPE'
    });
    expect(await match('SKU1_gallery.jpg', ['SKU1', 'SKU1_gallery'])).toMatchObject({
      status: 'ambiguous'
    });
  });
});
