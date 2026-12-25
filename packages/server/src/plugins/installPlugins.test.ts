import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { loadPluginConfig } from '../config';
import { findConnector, listRules } from './extensions';
import { installPlugins, pluginConfig, type ServerPlugin } from './serverPlugin';

const rule = { label: 'R', inputs: [], target: 'x', derive: () => undefined };

/** A plugin with one group, `g`, and an attribute in the groups given. */
const withGroups = (groups: string[] | undefined) =>
  ({
    code: 'bad',
    attributeGroups: [{ code: 'g', label: 'G' }],
    attributes: [{ code: 'a', label: 'A', type: 'text', config: {}, groups }]
  }) as ServerPlugin;

describe('installPlugins', () => {
  it('gives items their full code and the settings of the plugin', () => {
    installPlugins(
      [
        {
          code: 'one',
          configSchema: z.object({ url: z.string().default('none') }),
          rules: [{ ...rule, code: 'r' }],
          connectors: [{ code: 'c', label: 'C' }]
        }
      ],
      { one: { url: 'here' } }
    );
    expect(listRules().map(found => found.code)).toEqual(['one.r']);
    expect(findConnector('one.c')).toMatchObject({ config: { url: 'here' } });
    expect(pluginConfig('one')).toEqual({ url: 'here' });
  });

  it.each<[string, ServerPlugin, Record<string, unknown>]>([
    [
      'settings the schema refuses',
      { code: 'bad', configSchema: z.object({ n: z.number() }) },
      { bad: { n: 'x' } }
    ],
    ['settings for a plugin that takes none', { code: 'bad' }, { bad: {} }],
    ['settings for a plugin that is not installed', { code: 'bad' }, { other: {} }],
    ['an invalid plugin code', { code: 'Bad.one' }, {}],
    [
      'a code too long for a source',
      { code: 'bad', rules: [{ ...rule, code: 'x'.repeat(46) }] },
      {}
    ],
    [
      'a code declared twice',
      {
        code: 'bad',
        rules: [
          { ...rule, code: 'r' },
          { ...rule, code: 'r' }
        ]
      },
      {}
    ],
    ['an attribute without a group', withGroups(undefined), {}],
    ['an attribute with an empty list of groups', withGroups([]), {}],
    ['an attribute in a group it does not declare', withGroups(['g', 'other']), {}],
    [
      'a translation service declared twice',
      {
        code: 'bad',
        translationServices: ['t', 't'].map(code => ({
          code,
          label: 'T',
          submit: async () => ({ external_id: 'x' }),
          poll: async () => ({ status: 'completed' as const, translations: [] })
        }))
      },
      {}
    ]
  ])('refuses %s', (_, plugin, config) => {
    expect(() => installPlugins([plugin], config)).toThrow();
  });
});

describe('loadPluginConfig', () => {
  it('reads settings by plugin code', () => {
    expect(loadPluginConfig({})).toEqual({});
    expect(loadPluginConfig({ PLUGIN_CONFIG: '{"a":{"b":1}}' })).toEqual({ a: { b: 1 } });
    expect(() => loadPluginConfig({ PLUGIN_CONFIG: '{' })).toThrow('not valid JSON');
    expect(() => loadPluginConfig({ PLUGIN_CONFIG: '[1]' })).toThrow('Invalid configuration');
  });
});
