import type { AccessMeta, AccessSpec } from '@hyllahq/api-types/accessMeta';
import { protectedContract, publicContract } from '@hyllahq/api-types/contract';
import { entitySearchFilterShape, listOptionKeys } from '@hyllahq/api-types/entitiesContract';
import { recordFilterInputSchema, recordFilterSchema } from '@hyllahq/api-types/recordFilter';
import { OpenAPIGenerator } from '@orpc/openapi';
import { ZodToJsonSchemaConverter } from '@orpc/zod/zod4';
import { defineHandler } from 'h3';
import { z } from 'zod';
import { API_PREFIX } from './orpcHandler';

/** What the spec documents: every procedure but the development ones. */
const documented = { ...publicContract, ...protectedContract };

type Operation = {
  operationId?: string;
  description?: string;
  parameters?: { name: string; deprecated?: boolean }[];
  security?: unknown[];
};
type Spec = { paths?: Record<string, Record<string, Operation>> };

/** The parameters of a search that a record filter replaces. */
const replaced = new Set(
  Object.keys(entitySearchFilterShape).filter(
    name => !(listOptionKeys as readonly string[]).includes(name)
  )
);

/** The access rule of each procedure, by its operation id (the path of the procedure, dotted). */
const accessByOperation = () => {
  const rules = new Map<string, AccessSpec | undefined>();
  const walk = (node: unknown, path: string[]) => {
    if (node === null || typeof node !== 'object') return;
    const definition = (node as { '~orpc'?: { meta?: AccessMeta } })['~orpc'];
    if (definition !== undefined) {
      rules.set(path.join('.'), definition.meta?.access);
      return;
    }
    for (const [key, child] of Object.entries(node)) walk(child, [...path, key]);
  };
  walk(documented, []);
  return rules;
};

/** Who may call a procedure, in words, for its description. */
export const describeAccess = (spec: AccessSpec | undefined) => {
  if (spec === undefined || spec === 'public') return 'Access: anyone.';
  if (spec === 'authenticated') return 'Access: any signed in user or API token.';
  if (spec === 'session') return 'Access: a signed in person; API tokens are refused.';
  if (spec === 'admin') return 'Access: platform administrators; API tokens are refused.';
  if (spec === 'supplier') return 'Access: a person of a supplier; API tokens are refused.';
  const tokens = spec.session === true ? '; API tokens are refused' : '';
  return `Access: \`${spec.capability}\` in the workspace${tokens}.`;
};

/**
 * The OpenAPI 3.1 document of the API, generated from the contracts. Every operation but the
 * public ones needs a bearer token: a session's access token or an API token (`hqt_…`). The
 * browser sends the session in a cookie instead.
 */
export const generateOpenApiSpec = async () => {
  const generator = new OpenAPIGenerator({
    schemaConverters: [
      new ZodToJsonSchemaConverter({
        interceptors: [
          options => {
            const [required, json] = options.next();
            const deprecated = z.globalRegistry.get(options.schema)?.deprecated === true;
            return [
              required,
              deprecated && typeof json === 'object' ? { ...json, deprecated } : json
            ];
          }
        ]
      })
    ]
  });
  const spec = (await generator.generate(documented, {
    info: {
      title: 'HyllaHQ API',
      version: '1',
      description:
        'The REST API of HyllaHQ. Everything the web app does goes through it. See docs/api.md ' +
        'for the conventions.'
    },
    servers: [{ url: API_PREFIX }],
    // Written once instead of wherever records are selected
    commonSchemas: {
      RecordFilter: { schema: recordFilterSchema },
      RecordFilterInput: { schema: recordFilterInputSchema }
    },
    components: {
      securitySchemes: {
        bearer: {
          type: 'http',
          scheme: 'bearer',
          description: 'An API token (hqt_…) or the access token of a session'
        }
      }
    },
    security: [{ bearer: [] }]
  })) as Spec & Record<string, unknown>;

  const rules = accessByOperation();
  for (const operations of Object.values(spec.paths ?? {})) {
    for (const operation of Object.values(operations)) {
      const rule = rules.get(operation.operationId ?? '');
      if (rule === 'public') operation.security = [];
      const access = describeAccess(rule);
      const { parameters = [] } = operation;
      if (parameters.some(({ name }) => name === 'record_filter')) {
        // The list of records also has some of them as filters on each record itself
        const own = parameters.some(({ name }) => name === 'root_matches')
          ? ['status', 'family_ids', 'catalog']
          : [];
        for (const parameter of parameters) {
          if (replaced.has(parameter.name) && !own.includes(parameter.name)) {
            parameter.deprecated = true;
          }
        }
      }
      operation.description =
        operation.description === undefined ? access : `${operation.description}\n\n${access}`;
    }
  }
  return spec;
};

/** Serves the document at /api/openapi.json, to anyone; it describes the API, not its data. */
export const createOpenApiHandler = () => {
  let spec: Promise<unknown> | undefined;
  return defineHandler(async event => {
    if (event.req.method !== 'GET' || event.url.pathname !== `${API_PREFIX}/openapi.json`) {
      return undefined;
    }
    spec ??= generateOpenApiSpec();
    return spec;
  });
};
