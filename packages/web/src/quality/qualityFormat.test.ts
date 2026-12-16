import type { QualityCell } from '@hyllahq/api-types/qualityContract';
import { describe, expect, it } from 'vitest';
import { describeCriterion, failedCriteria, skippedNote, spellingNote } from './qualityFormat';

const names = { attribute: (id: string) => id.toUpperCase(), role: (code: string) => code };
const base = { id: 'c', entity_type_id: 't', weight: 1, channel: null };

const cell = (criteria: QualityCell['criteria']): QualityCell => ({
  channel: 'web',
  locale: 'en',
  score: null,
  criteria,
  spelling: []
});

const result = {
  criterion_id: 'c',
  kind: 'spelling' as const,
  weight: 1,
  attribute_ids: ['name']
};

describe('describeCriterion', () => {
  it('says what is asked for', () => {
    expect(
      describeCriterion(
        {
          ...base,
          kind: 'text_length',
          config: { attribute_id: 'name', min: 2, max: 9, unit: 'words' }
        },
        names
      )
    ).toBe('Text length: NAME, 2–9 words');
    expect(
      describeCriterion({ ...base, kind: 'spelling', config: { attribute_ids: [] } }, names)
    ).toBe('Spelling: all text');
  });
});

describe('findings of a cell', () => {
  it('lists only what lost points', () => {
    const judged = cell([
      { ...result, status: 'evaluated', fraction: 0.5 },
      { ...result, criterion_id: 'ok', status: 'evaluated', fraction: 1 }
    ]);
    expect(failedCriteria(judged, names.attribute)).toEqual([{ id: 'c', text: 'Spelling: NAME' }]);
    expect(spellingNote(judged, 'languagetool')).toBeUndefined();
  });

  it('explains why spelling was not judged', () => {
    const unsupported = cell([{ ...result, status: 'unsupported', fraction: null }]);
    expect(spellingNote(unsupported, 'none')).toContain('no spell checker');
    expect(spellingNote(unsupported, 'languagetool')).toContain('this language');
  });

  it('names the texts too long to check', () => {
    const judged = cell([{ ...result, status: 'evaluated', fraction: 1 }]);
    expect(skippedNote(judged, names.attribute)).toBeUndefined();
    const skipped = cell([
      {
        ...result,
        status: 'evaluated',
        fraction: 1,
        skipped: [{ attribute_id: 'body', reason: 'too_long' }]
      }
    ]);
    expect(skippedNote(skipped, names.attribute)).toBe(
      'Spelling is not checked for BODY: the text is too long for the spell checker.'
    );
  });
});
