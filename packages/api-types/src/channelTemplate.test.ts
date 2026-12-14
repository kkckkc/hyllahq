import { describe, expect, it } from 'vitest';
import { parseTemplate, placeholdersOf, renderTemplate, TemplateError } from './channelTemplate';

const render = (template: string, values: Record<string, string> = {}) =>
  renderTemplate(parseTemplate(template), code => values[code]);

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
});
