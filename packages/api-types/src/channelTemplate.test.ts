import { describe, expect, it } from 'vitest';
import {
  missesRequired,
  parseTemplate,
  placeholdersOf,
  renderTemplate,
  TemplateError
} from './channelTemplate';

const render = (template: string, values: Record<string, string> = {}) =>
  renderTemplate(parseTemplate(template), {
    text: ({ code }) => values[code],
    items: ({ code }) => [values[code] ?? '']
  });

const lists: Record<string, string[]> = {
  materials: ['Cotton', ' wool ', ''],
  uses: ['Outdoor', 'cotton'],
  features: ['Warm', 'Dry']
};

const renderLists = (template: string) =>
  renderTemplate(parseTemplate(template), {
    text: ({ code, index }) =>
      typeof index === 'number' ? lists[code]?.[index] : lists[code]?.join(', '),
    items: ({ code, index }) =>
      typeof index === 'number' ? [lists[code]?.[index] ?? ''] : (lists[code] ?? [])
  });

const problemOf = (template: string) => {
  try {
    parseTemplate(template);
  } catch (error) {
    return error instanceof TemplateError ? error.problem : error;
  }
  return null;
};

describe('channel templates', () => {
  it('inserts values and drops optional parts that miss one', () => {
    const template = '{brand} {name}[ - {color}]';
    expect(render(template, { brand: 'Acme', name: 'Mug', color: 'Red' })).toBe('Acme Mug - Red');
    expect(render(template, { brand: 'Acme', name: 'Mug' })).toBe('Acme Mug');
    expect(render(template, { brand: 'Acme', name: 'Mug', color: '' })).toBe('Acme Mug');
  });

  it('trims the result, which may be empty', () => {
    expect(render('{brand} {name}', { name: 'Mug' })).toBe('Mug');
    expect(render('{brand} {name}')).toBe('');
    expect(render('[Size {size}]')).toBe('');
    expect(render('[always]')).toBe('always');
  });

  it('takes escaped characters and other backslashes literally', () => {
    expect(render('\\{a\\} \\[b\\] \\\\ \\n')).toBe('{a} [b] \\ \\n');
  });

  it('lists each attribute once, plugin attributes included', () => {
    expect(placeholdersOf(parseTemplate('{a} [{a} {plugin.b}]'))).toEqual(['a', 'plugin.b']);
  });

  it('names what is wrong with a template', () => {
    expect(problemOf('{a')).toBe('unclosed_brace');
    expect(problemOf('a}')).toBe('stray_brace');
    expect(problemOf('{}')).toBe('bad_placeholder');
    expect(problemOf('{Brand name}')).toBe('bad_placeholder');
    expect(problemOf('[a')).toBe('unclosed_bracket');
    expect(problemOf('a]')).toBe('stray_bracket');
    expect(problemOf('[a [b]]')).toBe('nested_bracket');
  });

  it('reads one item, which is missing when there is none', () => {
    expect(renderLists('{features[0].name}: {features[ 1 ].name}')).toBe('Warm: Dry');
    expect(renderLists('{materials[0]}[, {materials[9]}]')).toBe('Cotton');
  });

  it('joins values without empty ones or repeats', () => {
    expect(renderLists('{join(materials, uses, " ")}')).toBe('Cotton wool Outdoor');
    expect(renderLists('{ join( features[*].name , " / " ) }!')).toBe('Warm / Dry!');
    expect(renderLists('{join(uses[1], features[0].name, ", ")}')).toBe('cotton, Warm');
    expect(renderLists('a[ {join(nope, ", ")}]')).toBe('a');
  });

  it('takes any separator, also braces and escaped quotes', () => {
    expect(renderLists('{join(features[*].name, "}")}')).toBe('Warm}Dry');
    expect(renderLists('{join(features[*].name, "\\"\\\\")}')).toBe('Warm"\\Dry');
    expect(renderLists('{join(features[*].name, "")}')).toBe('WarmDry');
  });

  it('still reads an attribute called join', () => {
    expect(render('{join}', { join: 'x' })).toBe('x');
  });

  it('says when a value outside the optional parts is missing', () => {
    const misses = (template: string) =>
      missesRequired(parseTemplate(template), {
        text: () => '',
        items: ({ code }) => lists[code] ?? []
      });
    expect(misses('a[{b}]')).toBe(false);
    expect(misses('{b}')).toBe(true);
    expect(misses('{join(nope, materials, " ")}')).toBe(false);
    expect(misses('{join(nope, " ")}')).toBe(true);
  });

  it('names what is wrong with an item or a join, and where', () => {
    const whereOf = (template: string) => {
      try {
        parseTemplate(template);
      } catch (error) {
        if (error instanceof TemplateError) return [error.problem, error.position];
      }
      return null;
    };
    expect(whereOf('ab {c')).toEqual(['unclosed_brace', 3]);
    expect(whereOf('ab [c')).toEqual(['unclosed_bracket', 3]);
    expect(whereOf('{a[x]}')).toEqual(['bad_index', 0]);
    expect(whereOf('{a[-1]}')).toEqual(['bad_index', 0]);
    expect(whereOf('{a[*].b}')).toEqual(['all_outside_join', 0]);
    expect(whereOf('{join(a, b)}')).toEqual(['bad_join', 10]);
    expect(whereOf('{join(" ")}')).toEqual(['bad_join', 6]);
    expect(whereOf('{join(a, " ") b}')).toEqual(['bad_join', 14]);
    expect(whereOf('{join(a, " )}')).toEqual(['unclosed_quote', 9]);
    expect(whereOf('{join(A, " ")}')).toEqual(['bad_placeholder', 6]);
  });
});
