import { describe, expect, it } from 'vitest';
import {
  catalogScope,
  channelGroups,
  channelName,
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

  it('offers shared values, then each catalog with its channels, then other channels', () => {
    const unordered = [
      ...channels.toReversed(),
      { code: 'trade', label: 'Trade portal', catalog_code: 'not_listed' }
    ];
    expect(
      scopeChoices(catalogs, unordered).map(({ label, fullLabel, nested }) => [
        label,
        fullLabel,
        nested
      ])
    ).toEqual([
      ['Shared', 'Shared', false],
      ['Web assortment (all channels)', 'Web assortment (all channels)', false],
      ['Web shop', 'Web shop · Web assortment', true],
      ['Print', 'Print', false],
      ['Trade portal', 'Trade portal', false]
    ]);
  });

  it('lists the channels of catalogs that cannot be picked below them', () => {
    const others = [
      ...catalogs,
      { code: 'trade', label: 'Trade' },
      { code: 'empty', label: 'Empty' }
    ];
    const portal = { code: 'portal', label: 'Portal', catalog_code: 'trade' };
    expect(
      scopeChoices(catalogs, [...channels, portal], others)
        .slice(3)
        .map(({ label, fullLabel, nested, disabled }) => [label, fullLabel, nested, disabled])
    ).toEqual([
      ['Trade (record not in this catalog)', 'Trade (record not in this catalog)', false, true],
      ['Portal', 'Portal · Trade', true, false],
      ['Print', 'Print', false, false]
    ]);
  });

  it('groups channels by catalog, without catalogs that have none', () => {
    const listed = [{ code: 'empty', label: 'Empty' }, ...catalogs];
    expect(
      channelGroups(listed, channels.toReversed()).map(group => [
        group.catalog?.code,
        group.channels.map(channel => channel.code)
      ])
    ).toEqual([
      ['web', ['web']],
      [undefined, ['print']]
    ]);
  });

  it('names a channel with its catalog', () => {
    expect(channels.map(channel => channelName(channel, catalogs))).toEqual([
      'Web shop · Web assortment',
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
