import { NO_MAPPING_SETTINGS } from '@hyllahq/api-types/channelMappings';
import { describe, expect, it } from 'vitest';
import { fieldNamesOf, sentNames, withSentNames } from './fieldNames';

/** Attributes with their code as id, each a day younger than the one before. */
const attributes = (...codes: string[]) =>
  codes.map((code, day) => ({ id: `id:${code}`, code, created_at: new Date(day * 86_400_000) }));

const channel = (mapped: Record<string, string> = {}, templates: string[] = []) => ({
  attribute_mappings: Object.entries(mapped).map(([code, target_field]) => ({
    ...NO_MAPPING_SETTINGS,
    attribute_id: `id:${code}`,
    target_field
  })),
  templates: templates.map(target_field => ({ target_field, template: 'x', locale_templates: {} }))
});

describe('fieldNamesOf', () => {
  it('names what the channel has not named by its code, with _ for a dot', () => {
    expect([...fieldNamesOf(channel({ name: 'title' }), attributes('name', 'dpp.gtin'))]).toEqual([
      ['id:dpp.gtin', 'dpp_gtin']
    ]);
  });

  it('gives way to the names of the channel and to fixed columns', () => {
    const names = fieldNamesOf(
      channel({ name: 'color' }, ['slogan']),
      attributes('name', 'color', 'slogan', 'level')
    );
    expect([...names.values()]).toEqual(['color_2', 'slogan_2', 'level_2']);
  });

  it('keeps the names of older attributes when one is added', () => {
    const before = fieldNamesOf(channel({}, ['a']), attributes('a', 'x.y'));
    const after = fieldNamesOf(channel({}, ['a']), attributes('a', 'x.y', 'x_y', 'a_2').reverse());
    expect(Object.fromEntries(before)).toEqual({ 'id:a': 'a_2', 'id:x.y': 'x_y' });
    expect(Object.fromEntries(after)).toEqual({
      ...Object.fromEntries(before),
      'id:x_y': 'x_y_2',
      'id:a_2': 'a_2_2'
    });
  });

  it('goes by the code when attributes were made at the same time', () => {
    const at = new Date(0);
    const same = attributes('x_y', 'x.y').map(attribute => ({ ...attribute, created_at: at }));
    expect(fieldNamesOf(channel(), same)).toEqual(fieldNamesOf(channel(), same.toReversed()));
  });
});

describe('sentNames', () => {
  it('has a field that the channel no longer has give way', () => {
    const names = fieldNamesOf(channel(), attributes('color'));
    expect(Object.fromEntries(sentNames(names, ['id:color', 'color', 'color_2', 'size']))).toEqual({
      'id:color': 'color',
      color: 'color_3',
      color_2: 'color_2',
      size: 'size'
    });
  });

  it('names the values of rows, and leaves rows without any', () => {
    const names = fieldNamesOf(channel(), attributes('color'));
    expect(withSentNames([{ values: { 'id:color': 1 } }, { values: null }], names)).toEqual([
      { values: { color: 1 } },
      { values: null }
    ]);
  });
});
