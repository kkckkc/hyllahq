import { z } from 'zod';
import type { SuggestionRequest } from './aiProviders';
import type { ConnectorRecord, PulledPage } from './connectors';
import type { ServerPlugin } from './serverPlugin';

/** What the connector and AI provider of the plugin were given, and what they answer. */
export const fixtureCalls = {
  pushed: [] as ConnectorRecord[][],
  pages: [] as PulledPage[],
  cursors: [] as unknown[],
  requests: [] as SuggestionRequest[],
  suggestion: 'A suggestion' as unknown,
  /** Fails the next call of the connector */
  failNext: false,
  reset() {
    this.pushed = [];
    this.pages = [];
    this.cursors = [];
    this.requests = [];
    this.suggestion = 'A suggestion';
    this.failNext = false;
  }
};

const failIfAsked = () => {
  if (!fixtureCalls.failNext) return;
  fixtureCalls.failNext = false;
  throw new Error('The other system is down');
};

/** A plugin with one of each extension point, for tests. */
export const fixtureExtensionsPlugin: ServerPlugin = {
  code: 'ext',
  configSchema: z.object({ factor: z.number().default(1) }),
  attributeGroups: [{ code: 'things', label: 'Things' }],
  attributes: [
    ...['a', 'b', 'sum'].map(code => ({
      code,
      label: code,
      type: 'number' as const,
      config: { decimals: 0 },
      groups: ['things'],
      overridable: true
    })),
    ...['note', 'fragile'].map(code => ({
      code,
      label: code,
      type: 'text' as const,
      config: {},
      groups: ['things']
    }))
  ],
  entityTypes: [{ code: 'item', label: 'Item', baseGroups: ['ext.things'] }],
  rules: [
    {
      code: 'sum',
      label: 'Sum',
      inputs: ['ext.a', 'ext.b'],
      target: 'ext.sum',
      derive: (values, config) => {
        const a = values['ext.a'];
        const b = values['ext.b'];
        if (typeof a !== 'number' || typeof b !== 'number') return undefined;
        return (a + b) * (config as { factor: number }).factor;
      }
    },
    {
      code: 'broken',
      label: 'Broken',
      inputs: ['ext.fragile'],
      target: 'ext.note',
      derive: () => {
        throw new Error('This rule is broken');
      }
    }
  ],
  connectors: [
    {
      code: 'memory',
      label: 'Memory',
      push: async records => {
        failIfAsked();
        fixtureCalls.pushed.push(records);
      },
      pull: async cursor => {
        fixtureCalls.cursors.push(cursor);
        const index = typeof cursor === 'number' ? cursor : 0;
        if (index > 0) failIfAsked();
        const page = fixtureCalls.pages[index];
        return page ?? { records: [], cursor: index, done: true };
      }
    }
  ],
  aiProviders: [
    {
      code: 'echo',
      label: 'Echo',
      suggest: async request => {
        fixtureCalls.requests.push(request);
        return { value: fixtureCalls.suggestion, model: 'echo-1' };
      }
    }
  ]
};
