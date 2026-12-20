import { describe, expect, it } from 'vitest';
import {
  catalogScope,
  channelScope,
  placeParts,
  scopeChoices,
  scopeFromId,
  scopeId,
  scopeName,
  sharedScope,
  valueCatalogOf
} from './contentScope';

const catalogs = [{ code: 'web', label: 'Web assortment' }];
const channels = [
  { code: 'web', label: 'Web shop', catalog_code: 'web' },
  { code: 'print', label: 'Print', catalog_code: null }
];

describe('content scope', () => {
  it('tells a catalog from a channel with the same code', () => {
    for (const scope of [sharedScope, catalogScope('web'), channelScope('web')]) {
      expect(scopeFromId(scopeId(scope))).toEqual(scope);
    }
    expect(scopeId(catalogScope('web'))).not.toBe(scopeId(channelScope('web')));
  });

  it('offers shared values first, then catalogs and channels', () => {
    expect(scopeChoices(catalogs, channels).map(choice => choice.label)).toEqual([
      'Shared',
      'Catalog: Web assortment',
      'Web shop',
      'Print'
    ]);
  });

  it('names a scope by its code when the label is unknown', () => {
    expect(scopeName(catalogScope('gone'), catalogs, channels)).toBe('Catalog: gone');
    expect(scopeName({ catalog: '', channel: '' })).toBe('Shared');
  });

  it('leaves out of a place what the value is not scoped by', () => {
    expect(placeParts({ locale: '*', ...sharedScope })).toEqual([]);
    expect(placeParts({ locale: 'en', ...catalogScope('web') }, catalogs)).toEqual([
      'en',
      'Catalog: Web assortment'
    ]);
  });

  it('puts the value of a channel in the catalog of the channel', () => {
    expect(valueCatalogOf(catalogScope('se'), channels)).toBe('se');
    expect(valueCatalogOf(channelScope('web'), channels)).toBe('web');
    expect(valueCatalogOf(channelScope('print'), channels)).toBe('');
    expect(valueCatalogOf(sharedScope, channels)).toBe('');
  });
});
