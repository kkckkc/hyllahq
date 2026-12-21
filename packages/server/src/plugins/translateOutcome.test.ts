import { describe, expect, it } from 'vitest';
import { checkTranslations, guestSegmentOf } from './translateOutcome';
import type { TranslationSegment } from './translationServices';

const segment = (key: string, extra: Partial<TranslationSegment> = {}): TranslationSegment => ({
  key,
  entity_id: 'e1',
  attribute: 'name',
  catalog: '*',
  channel: '*',
  type: 'text',
  max_length: null,
  source: 'Tent',
  context: { title: 'Tent', attribute_label: 'Name' },
  ...extra
});

describe('guestSegmentOf', () => {
  it('leaves out the ids of the record and the attribute', () => {
    expect(Object.keys(guestSegmentOf(segment('a')))).toEqual([
      'key',
      'type',
      'max_length',
      'source',
      'context'
    ]);
  });
});

describe('checkTranslations', () => {
  const segments = [segment('a'), segment('b', { max_length: 3 })];

  it('accepts a translation for each segment', () => {
    const checked = checkTranslations(segments, {
      translations: [
        { key: 'a', value: 'Tält', details: { engine: 'x' } },
        { key: 'b', value: 'Tä' }
      ]
    });
    expect(checked).toMatchObject({ problem: null });
    expect(checked.translations).toEqual([
      { key: 'a', value: 'Tält', details: { engine: 'x' } },
      { key: 'b', value: 'Tä' }
    ]);
    expect(checked.errors.size).toBe(0);
  });

  it('rejects a key that was not sent, and a key answered twice', () => {
    expect(
      checkTranslations(segments, { translations: [{ key: 'z', value: 'x' }] }).problem
    ).toContain("'z'");
    expect(
      checkTranslations(segments, {
        translations: [
          { key: 'a', value: 'x' },
          { key: 'a', value: 'y' }
        ]
      }).problem
    ).toContain('more than one');
  });

  it('fails only the segments with no usable translation', () => {
    const checked = checkTranslations(segments, {
      translations: [{ key: 'b', value: 'too long' }]
    });
    expect(checked.problem).toBeNull();
    expect(checked.translations).toEqual([]);
    expect(checked.errors.get('a')).toMatch(/did not translate/);
    expect(checked.errors.get('b')).toMatch(/more than 3 characters/);
    expect(
      checkTranslations(segments, { translations: [{ key: 'a', value: 5 }] }).errors.get('a')
    ).toMatch(/no text/);
  });
});
