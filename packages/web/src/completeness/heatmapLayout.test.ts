import { describe, expect, it } from 'vitest';
import { heatTier, heatmapLayout, type FamilyCell } from './heatmapLayout';

const cell = (family_id: string, channel: string, locale: string, score: number, entities = 4) =>
  ({
    family_id,
    channel,
    locale,
    score,
    entities,
    complete: 0
  }) satisfies FamilyCell;

describe('heatTier', () => {
  it('bands the score', () => {
    expect([100, 95, 94, 85, 84, 70, 69, 0].map(heatTier)).toEqual([
      'ready',
      'ready',
      'nearly',
      'nearly',
      'gaps',
      'gaps',
      'blocking',
      'blocking'
    ]);
  });
});

describe('heatmapLayout', () => {
  const channels = [
    { code: 'web', label: 'Web shop' },
    { code: 'print', label: 'Print' },
    { code: 'feed', label: 'Feed' }
  ];
  const families = [
    { id: 'jackets', label: 'Jackets' },
    { id: 'empty', label: 'Empty' },
    { id: 'tents', label: 'Tents' }
  ];

  it('keeps the order of channels and families and leaves out what is not scored', () => {
    const layout = heatmapLayout(
      [
        cell('tents', 'web', 'sv', 90, 2),
        cell('jackets', 'web', 'sv', 80, 5),
        cell('jackets', 'web', 'en', 100, 5),
        cell('jackets', 'feed', '', 60, 3)
      ],
      channels,
      families
    );
    expect(layout.channels).toEqual([
      { code: 'web', label: 'Web shop', locales: ['en', 'sv'] },
      { code: 'feed', label: 'Feed', locales: [''] }
    ]);
    expect(layout.columns.map(column => `${column.channel}|${column.locale}`)).toEqual([
      'web|en',
      'web|sv',
      'feed|'
    ]);
    expect(layout.rows.map(row => [row.label, row.records])).toEqual([
      ['Jackets', 5],
      ['Tents', 2]
    ]);
    expect(layout.rows[0]?.cells.map(c => c?.score)).toEqual([100, 80, 60]);
    // Tents have nothing required in English or for the feed
    expect(layout.rows[1]?.cells.map(c => c?.score)).toEqual([undefined, 90, undefined]);
  });
});
