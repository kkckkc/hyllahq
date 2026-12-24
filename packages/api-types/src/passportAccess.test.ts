import { describe, expect, it } from 'vitest';
import {
  ACCESS_LEVEL_POINTS,
  AUDIENCE_ACCESS,
  needsRecords,
  PASSPORT_AUDIENCES
} from './passportAccess';

const pointsOf = (audience: (typeof PASSPORT_AUDIENCES)[number]) =>
  AUDIENCE_ACCESS[audience].map(level => ACCESS_LEVEL_POINTS[level]);

describe('the access to restricted passport data', () => {
  it('is by point of Annex XIII for each kind of reader', () => {
    expect(
      Object.fromEntries(PASSPORT_AUDIENCES.map(audience => [audience, pointsOf(audience)]))
    ).toEqual({
      repair: ['2(a)', '2(b)', '2(c)', '2(d)'],
      treatment: ['2(a)', '2(c)', '2(d)'],
      dismantler: ['2(d)'],
      purchaser: ['2(b)', '2(d)', '4'],
      purchaser_agent: ['4'],
      authority: ['2(a)', '2(b)', '2(c)', '2(d)', '3']
    });
  });

  it('is limited to named records where it is about an individual battery', () => {
    expect(PASSPORT_AUDIENCES.filter(needsRecords)).toEqual(['purchaser', 'purchaser_agent']);
  });
});
