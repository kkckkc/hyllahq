import { z } from 'zod';
import type { SuggestionRequest } from './aiProviders';
import type { ConnectorRecord, PulledPage } from './connectors';
import type { NotificationMessage } from './notificationChannels';
import type { ServerPlugin } from './serverPlugin';
import type { TranslationJobRequest, TranslationJobState } from './translationServices';

/**
 * What the connector, AI provider and translation service of the plugin were given, and what they
 * answer.
 */
export const fixtureCalls = {
  pushed: [] as ConnectorRecord[][],
  pages: [] as PulledPage[],
  cursors: [] as unknown[],
  requests: [] as SuggestionRequest[],
  suggestion: 'A suggestion' as unknown,
  /** Fails the next call of the connector or translation service */
  failNext: false,
  /** The notifications the notification channel was given */
  notifications: [] as NotificationMessage[],
  /** The jobs the translation service was sent */
  submitted: [] as TranslationJobRequest[],
  /** What the next polls of the translation service answer, in turn; the last one repeats */
  polls: [] as TranslationJobState[],
  polled: [] as string[],
  cancelled: [] as string[],
  reset() {
    this.pushed = [];
    this.pages = [];
    this.cursors = [];
    this.requests = [];
    this.suggestion = 'A suggestion';
    this.failNext = false;
    this.notifications = [];
    this.submitted = [];
    this.polls = [];
    this.polled = [];
    this.cancelled = [];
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
  notificationChannels: [
    {
      code: 'memory',
      label: 'Memory',
      deliver: async message => {
        fixtureCalls.notifications.push(message);
      }
    }
  ],
  translationServices: [
    {
      code: 'memory',
      label: 'Memory translations',
      submit: async job => {
        failIfAsked();
        fixtureCalls.submitted.push(job);
        return { external_id: `ext-${job.id}` };
      },
      poll: async external_id => {
        failIfAsked();
        fixtureCalls.polled.push(external_id);
        const state =
          fixtureCalls.polls.length > 1 ? fixtureCalls.polls.shift() : fixtureCalls.polls[0];
        return state ?? { status: 'in_progress', translations: [] };
      },
      cancel: async external_id => {
        fixtureCalls.cancelled.push(external_id);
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
