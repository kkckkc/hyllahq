import type { Attribute } from '@hyllahq/api-types/attributesContract';
import { describe, expect, it } from 'vitest';
import { buildInheritance, type LevelValue, requiredGaps, resetObstacle } from './inheritance';

const attribute = (id: string) => ({ id }) as unknown as Attribute;
const path = [{ id: 'root' }, { id: 'moss' }, { id: 'moss-m' }];
const levels = [
  { axes: ['colour'], attributes: ['colour_note'] },
  { axes: ['size'], attributes: ['ean'] }
];
const shared = { catalog: '*', channel: '*' };

const value = (
  id: string,
  holder: string,
  content: unknown = `${id} on ${holder}`
): LevelValue => ({
  attribute_id: id,
  value: content,
  from: { entity_id: holder, locale: '*', ...shared, source: 'ui' },
  review: null
});
const reviewed = (of: LevelValue): LevelValue => ({
  ...of,
  review: { by: { id: 'u1', name: 'Ada' }, at: '2026-12-24T10:00:00.000Z' }
});

const build = (ids: string[], values: LevelValue[][], required: string[] = [], length = 3) =>
  buildInheritance({
    path: path.slice(0, length),
    levels,
    attributes: ids.map(attribute),
    values,
    required: new Set(required)
  });
const statesOf = (sections: ReturnType<typeof build>) =>
  sections[0]?.rows[0]?.cells.map(cell => cell.state);

describe('buildInheritance', () => {
  it('passes a value down from the level that defines it', () => {
    const name = value('name', 'root');
    expect(statesOf(build(['name'], [[name], [name], [name]]))).toEqual([
      'set',
      'inherited',
      'inherited'
    ]);
  });

  it('does not allow an attribute above its level', () => {
    const note = value('colour_note', 'moss');
    expect(statesOf(build(['colour_note'], [[], [note], [note]]))).toEqual([
      'not_allowed',
      'set',
      'inherited'
    ]);
  });

  it('shows what an override replaces', () => {
    const above = value('name', 'root');
    const own = value('name', 'moss-m');
    const [section] = build(['name'], [[above], [above], [own]]);
    expect(section?.rows[0]).toMatchObject({ hasOverride: true, hasGap: false });
    expect(section?.rows[0]?.cells[2]).toEqual({
      state: 'override',
      resolved: own,
      replaced: above
    });
  });

  it('counts an own value as an override when the defining level has none', () => {
    const own = value('name', 'moss-m');
    const sections = build(['name'], [[], [], [own]], ['name']);
    expect(statesOf(sections)).toEqual(['empty', 'empty', 'override']);
    expect(sections[0]?.rows[0]?.cells[2]).toMatchObject({ replaced: undefined });
  });

  it('inherits an override from a level in between', () => {
    const middle = value('name', 'moss');
    expect(statesOf(build(['name'], [[value('name', 'root')], [middle], [middle]]))).toEqual([
      'set',
      'override',
      'inherited'
    ]);
  });

  it('tells confirmed overrides from those still to look at', () => {
    const root = value('name', 'root');
    const middle = value('name', 'moss');
    const own = value('name', 'moss-m');
    const flags = (values: LevelValue[][]) => {
      const row = build(['name'], values)[0]?.rows[0];
      return [row?.hasOverride, row?.hasUnreviewedOverride];
    };
    expect(flags([[root], [root], [root]])).toEqual([false, false]);
    expect(flags([[root], [root], [own]])).toEqual([true, true]);
    expect(flags([[root], [root], [reviewed(own)]])).toEqual([true, false]);
    // Every level of the path counts
    expect(flags([[root], [reviewed(middle)], [own]])).toEqual([true, true]);
    expect(flags([[root], [middle], [reviewed(own)]])).toEqual([true, true]);
    expect(flags([[root], [reviewed(middle)], [reviewed(middle)]])).toEqual([true, false]);
  });

  it('tells a required gap from an optional empty value', () => {
    const gap = build(['colour_note'], [[], [], []], ['colour_note']);
    expect(statesOf(gap)).toEqual(['not_allowed', 'missing', 'missing']);
    expect(gap[0]?.rows[0]?.hasGap).toBe(true);
    expect(statesOf(build(['colour_note'], [[], [], []]))).toEqual([
      'not_allowed',
      'empty',
      'empty'
    ]);
  });

  it('takes an empty value for no value', () => {
    const blank = value('name', 'root', '');
    expect(statesOf(build(['name'], [[blank], [blank], [blank]], ['name']))).toEqual([
      'missing',
      'missing',
      'missing'
    ]);
  });

  it('groups by defining level, once each, without what is defined below the record', () => {
    const sections = build(['ean', 'colour', 'name', 'brand', 'name'], [[], []], [], 2);
    expect(
      sections.map(section => [section.level, section.rows.map(row => row.attribute.id)])
    ).toEqual([
      [0, ['name', 'brand']],
      [1, ['colour']]
    ]);
  });
});

describe('requiredGaps', () => {
  const issue = (id: string, locale: string | null, channel: string, code = 'required') => ({
    attribute_id: id,
    locale,
    channel,
    code
  });
  const issues = [
    issue('any_locale', null, 'web'),
    issue('swedish', 'sv', 'web'),
    issue('print_only', 'en', 'print'),
    issue('broken', 'en', 'web', 'invalid')
  ];

  it('keeps to the locale and channel shown', () => {
    expect([...requiredGaps(issues, 'en', { catalog: '*', channel: 'web' })]).toEqual([
      'any_locale'
    ]);
    expect([...requiredGaps(issues, 'sv', { catalog: '*', channel: 'web' })]).toEqual([
      'any_locale',
      'swedish'
    ]);
  });

  it('holds shared content to every channel', () => {
    expect([...requiredGaps(issues, 'en', shared)]).toEqual(['any_locale', 'print_only']);
  });
});

describe('resetObstacle', () => {
  const own = value('name', 'moss-m');

  it('allows a value set by hand at the place shown', () => {
    expect(resetObstacle(own, { locale: '*', ...shared })).toBeNull();
  });

  it('refuses one from another place or source', () => {
    expect(resetObstacle(own, { locale: '*', catalog: '*', channel: 'web' })).toBe('place');
    expect(resetObstacle(own, { locale: 'en', ...shared })).toBe('place');
    expect(
      resetObstacle(
        { ...own, from: { ...own.from, source: 'import:erp' } },
        { locale: '*', ...shared }
      )
    ).toBe('source');
  });
});
