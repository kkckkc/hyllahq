import { describe, expect, it } from 'vitest';
import { actorKind, dayLabel, groupByDay } from './auditDisplay';

const now = new Date(Date.UTC(2026, 11, 10, 15, 0));
const at = (day: number, hour: number) => new Date(Date.UTC(2026, 11, day, hour)).toISOString();

describe('dayLabel', () => {
  it('names today and yesterday in the time zone of the user', () => {
    expect(dayLabel(at(10, 0), now)).toBe('Today');
    expect(dayLabel(at(9, 23), now)).toBe('Yesterday');
    expect(dayLabel(at(8, 12), now)).not.toMatch(/Today|Yesterday/);
  });
});

describe('groupByDay', () => {
  it('groups consecutive events of a day', () => {
    const groups = groupByDay(
      [{ created_at: at(10, 9) }, { created_at: at(10, 8) }, { created_at: at(9, 17) }],
      now
    );
    expect(groups.map(group => [group.day, group.entries.length])).toEqual([
      ['Today', 2],
      ['Yesterday', 1]
    ]);
  });
});

describe('actorKind', () => {
  it('tells people, tokens and the system apart', () => {
    expect(actorKind({ actor: 'u1', source: 'ui', token: null })).toBe('person');
    expect(actorKind({ actor: 'u1', source: 'api-token', token: 't1' })).toBe('token');
    expect(actorKind({ actor: null, source: 'job', token: null })).toBe('system');
  });
});
