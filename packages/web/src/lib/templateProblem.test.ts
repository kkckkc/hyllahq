import { describe, expect, it } from 'vitest';
import { fieldPlaceholderOf, fieldTemplateProblem, templateProblem } from './templateProblem';

const fields = [
  { code: 'brand', type: 'text' },
  { code: 'Item name', type: 'text' },
  { code: 'photo', type: 'asset_reference' },
  { code: 'size[eu]', type: 'table', config: { columns: [{ code: 'width' }] } }
];

describe('fieldTemplateProblem', () => {
  it('reads the fields of a channel, also links and names in quotes', () => {
    const text = '{brand}[ {"Item name"}] {photo} {"size[eu]"[0].width}';
    expect(fieldTemplateProblem(text, fields)).toBeNull();
  });

  it('speaks of fields', () => {
    expect(fieldTemplateProblem('{color}', fields)).toBe('The channel has no field color');
    expect(fieldTemplateProblem('{"size[eu]"}', fields)).toBe(
      'The field size[eu] is a table; name a row and a column, such as {"size[eu]"[0].width}'
    );
    expect(fieldTemplateProblem('a {Item name}', fields)).toBe(
      'A placeholder must be a field of the channel, such as {brand} or {"Item name"} (at character 3)'
    );
  });

  it('leaves the templates of a channel without quotes', () => {
    expect(templateProblem('{"brand"}', fields)).toContain('must be an attribute code');
  });
});

it('tells how a template reads a field', () => {
  expect(fields.map(fieldPlaceholderOf)).toEqual([
    '{brand}',
    '{"Item name"}',
    '{photo}',
    '{"size[eu]"[0].width}'
  ]);
});
