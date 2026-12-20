import type { PluginAiProvider } from '@hyllahq/server/plugins/aiProviders';
import type { PluginConnector } from '@hyllahq/server/plugins/connectors';
import type { DamAsset, DamSearchPage, PluginDam } from '@hyllahq/server/plugins/dams';
import type { PluginRule } from '@hyllahq/server/plugins/rules';
import type { ServerPlugin } from '@hyllahq/server/plugins/serverPlugin';
import type { PluginTranslationService } from '@hyllahq/server/plugins/translationServices';
import { z } from 'zod';
import { type Dimensions, dimensionsType } from './definition';

const configSchema = z.object({
  /** Where the connector sends records to and reads them from */
  url: z.url().optional(),
  /** Where the assets of the example DAM are */
  damUrl: z.url().optional(),
  /** Sent as a bearer token */
  token: z.string().optional()
});

export type ExampleConfig = z.infer<typeof configSchema>;

const totalWeight: PluginRule = {
  code: 'total_weight',
  label: 'Total weight',
  inputs: ['example.net_weight', 'example.packaging_weight'],
  target: 'example.total_weight',
  derive: values => {
    const net = values['example.net_weight'];
    const packaging = values['example.packaging_weight'];
    if (typeof net !== 'number' || typeof packaging !== 'number') return undefined;
    return Number((net + packaging).toFixed(3));
  }
};

const pageSchema = z.object({
  records: z.array(
    z.object({
      match: z.union([
        z.object({ id: z.string() }),
        z.object({ identifier: z.object({ system: z.string(), id: z.string() }) })
      ]),
      values: z.array(
        z.object({
          attribute: z.string(),
          locale: z.string().optional(),
          catalog: z.string().optional(),
          channel: z.string().optional(),
          value: z.unknown()
        })
      )
    })
  ),
  cursor: z.unknown(),
  done: z.boolean()
});

const request = async (url: URL, { token }: ExampleConfig, init: RequestInit) => {
  const response = await fetch(url, {
    ...init,
    headers: {
      'content-type': 'application/json',
      ...(token === undefined ? {} : { authorization: `Bearer ${token}` })
    }
  });
  if (!response.ok) throw new Error(`The other system answered ${response.status}`);
  return response;
};

const urlOf = ({ url }: ExampleConfig) => {
  if (url === undefined) throw new Error("Set 'url' of the example plugin in PLUGIN_CONFIG");
  return new URL(url);
};

const jsonConnector: PluginConnector<ExampleConfig> = {
  code: 'json',
  label: 'JSON over HTTP',
  push: async (records, { config, signal }) => {
    await request(urlOf(config), config, {
      method: 'POST',
      body: JSON.stringify({ records }),
      signal
    });
  },
  pull: async (cursor, { config, signal }) => {
    const url = urlOf(config);
    if (typeof cursor === 'string') url.searchParams.set('cursor', cursor);
    const response = await request(url, config, { signal });
    return pageSchema.parse(await response.json());
  }
};

const translationStateSchema = z.object({
  status: z.enum(['in_progress', 'completed', 'failed', 'cancelled']),
  message: z.string().optional(),
  translations: z.array(
    z.object({
      key: z.string(),
      value: z.unknown(),
      details: z.record(z.string(), z.unknown()).optional()
    })
  )
});

/** Where the translation jobs of the other system are, beside the address of the connector. */
const jobUrl = (config: ExampleConfig, id?: string) =>
  new URL(`translation-jobs${id === undefined ? '' : `/${encodeURIComponent(id)}`}`, urlOf(config));

/** Sends jobs to a translation management system over JSON, and asks for them until done. */
const jsonTranslations: PluginTranslationService<ExampleConfig> = {
  code: 'tms',
  label: 'Translation management (JSON)',
  submit: async (job, { config, signal }) => {
    // The id of the job lets the other system create it once when it is sent again
    const response = await request(jobUrl(config), config, {
      method: 'PUT',
      body: JSON.stringify(job),
      signal
    });
    return z.object({ external_id: z.string() }).parse(await response.json());
  },
  poll: async (external_id, { config, signal }) => {
    const response = await request(jobUrl(config, external_id), config, { signal });
    return translationStateSchema.parse(await response.json());
  },
  cancel: async (external_id, { config, signal }) => {
    await request(jobUrl(config, external_id), config, { method: 'DELETE', signal });
  }
};

/** Asks the DAM for one of its addresses; null when there is nothing there. */
const askDam = async (
  { damUrl, token }: ExampleConfig,
  path: string,
  signal: AbortSignal,
  query: Record<string, string | undefined> = {}
) => {
  if (damUrl === undefined) throw new Error('No DAM address is configured (damUrl)');
  const url = new URL(`${damUrl.replace(/\/$/, '')}/${path}`);
  for (const [name, value] of Object.entries(query)) {
    if (value !== undefined) url.searchParams.set(name, value);
  }
  const response = await fetch(url, {
    headers: token === undefined ? {} : { authorization: `Bearer ${token}` },
    signal
  });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`The DAM answered ${response.status}`);
  return response;
};

const assetPath = (id: string, part = '') => `assets/${encodeURIComponent(id)}${part}`;

/** A DAM over HTTP, with its assets described as `DamAsset` in JSON. */
const jsonDam: PluginDam<ExampleConfig> = {
  code: 'dam',
  label: 'Example DAM',
  search: async ({ text, cursor }, { config, signal }) => {
    const response = await askDam(config, 'assets', signal, { q: text, cursor });
    if (response === null) throw new Error('The DAM has no list of assets');
    return (await response.json()) as DamSearchPage;
  },
  get: async (id, { config, signal }) => {
    const response = await askDam(config, assetPath(id), signal);
    return response === null ? null : ((await response.json()) as DamAsset);
  },
  read: async (id, { config, signal }) => {
    const response = await askDam(config, assetPath(id, '/file'), signal);
    if (!response?.body) throw new Error('The DAM has no file for the asset');
    return response.body;
  },
  preview: async (id, { config, signal }) => {
    const response = await askDam(config, assetPath(id, '/preview'), signal);
    if (!response?.body) return null;
    return { content_type: response.headers.get('content-type') ?? '', body: response.body };
  }
};

/** Drafts a description from what the record holds. A real provider would ask a model. */
const templateProvider: PluginAiProvider<ExampleConfig> = {
  code: 'template',
  label: 'Template writer',
  suggest: async ({ attribute, values }) => {
    if (attribute.type !== 'text') throw new Error('Only text can be drafted');
    const weight = values['example.total_weight'];
    const size = values['example.dimensions'] as Dimensions | undefined;
    const parts = [
      typeof weight === 'number' ? `weighs ${weight} kg` : null,
      size ? `measures ${dimensionsType.display(size, {})}` : null
    ].filter(part => part !== null);
    return {
      value: parts.length === 0 ? 'A parcel.' : `A parcel that ${parts.join(' and ')}.`,
      model: 'template-1'
    };
  }
};

/** The server half of the example plugin. See `docs/plugins.md`. */
export const examplePlugin: ServerPlugin = {
  code: 'example',
  configSchema,
  attributeTypes: [{ definition: dimensionsType }],
  attributeGroups: [{ code: 'shipping', label: 'Shipping' }],
  attributes: [
    {
      code: 'net_weight',
      label: 'Net weight (kg)',
      type: 'number',
      config: { decimals: 3, min: 0 },
      groups: ['shipping']
    },
    {
      code: 'packaging_weight',
      label: 'Packaging weight (kg)',
      type: 'number',
      config: { decimals: 3, min: 0 },
      groups: ['shipping']
    },
    {
      code: 'total_weight',
      label: 'Total weight (kg)',
      type: 'number',
      config: { decimals: 3 },
      groups: ['shipping']
    },
    {
      code: 'dimensions',
      label: 'Dimensions',
      type: 'example.dimensions',
      config: {},
      groups: ['shipping']
    },
    {
      code: 'description',
      label: 'Shipping description',
      type: 'text',
      config: {},
      groups: ['shipping']
    }
  ],
  entityTypes: [{ code: 'parcel', label: 'Parcel', baseGroups: ['example.shipping'] }],
  rules: [totalWeight],
  connectors: [jsonConnector],
  dams: [jsonDam],
  aiProviders: [templateProvider],
  translationServices: [jsonTranslations]
};
