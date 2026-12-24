import { eventIterator, oc } from '@orpc/contract';
import { z } from 'zod';
import { access } from './accessMeta';
import { scopeSchema } from './valuesContract';

export const CONNECTOR_DIRECTIONS = ['push', 'pull'] as const;
export const connectorDirectionSchema = z.enum(CONNECTOR_DIRECTIONS);
export type ConnectorDirection = z.infer<typeof connectorDirectionSchema>;

const item = z.object({
  code: z.string().describe('The code with the plugin prefix'),
  label: z.string()
});

export const pluginSchema = z.object({
  code: z.string(),
  rules: z.array(item.extend({ inputs: z.array(z.string()), target: z.string() })),
  connectors: z.array(item.extend({ directions: z.array(connectorDirectionSchema) })),
  ai_providers: z.array(item)
});

export const connectorRunSchema = z.object({
  id: z.string(),
  connector: z.string(),
  direction: connectorDirectionSchema,
  status: z.enum(['queued', 'running', 'succeeded', 'failed', 'cancelled']),
  progress: z.object({
    done: z.number().int(),
    changed: z.number().int(),
    failed: z.number().int(),
    unchanged: z.number().int()
  }),
  error: z.string().nullable(),
  record_errors: z
    .array(
      z.object({
        record_ref: z.string(),
        field: z.string().nullable(),
        code: z.string(),
        message: z.string()
      })
    )
    .describe('The first 100 records or values that could not be written')
});

export const suggestionSchema = z.object({
  id: z.string().describe('The proposal'),
  attribute_id: z.string(),
  locale: scopeSchema,
  catalog: scopeSchema,
  channel: scopeSchema,
  source: z.string().describe('`ai:` and the code of the provider'),
  state: z.enum(['active', 'proposed', 'rejected']),
  value: z.unknown(),
  model: z.string().nullable(),
  change_request_id: z
    .string()
    .nullable()
    .describe(
      'Accepted where the change policy has the user propose: the request that waits for approval, ' +
        'until which the value stays as it is'
    )
});

export const suggestionEventSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('delta'), text: z.string() }),
  z.object({ type: z.literal('done'), suggestion: suggestionSchema })
]);

export type SuggestionEvent = z.infer<typeof suggestionEventSchema>;

const workspaceParam = z.object({ workspace: z.string() });

const address = workspaceParam.extend({
  id: z.string().describe('The entity'),
  attribute_id: z.string(),
  locale: scopeSchema,
  catalog: scopeSchema,
  channel: scopeSchema
});

const editsValue = access({
  capability: 'data.edit',
  proposes: true,
  entity: ['id'],
  locale: 'locale',
  catalog: 'catalog',
  channel: 'channel',
  attribute: 'attribute_id'
});

const valuePath =
  '/workspaces/{workspace}/entities/{id}/values/{attribute_id}/{locale}/{catalog}/{channel}';

/** What the plugins of the installation add beyond the data model. */
export const extensionsContract = {
  extensions: {
    list: oc
      .meta(access({ capability: 'workspace.view' }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/extensions',
        description: 'The installed plugins with their rules, connectors and AI providers'
      })
      .input(workspaceParam)
      .output(z.array(pluginSchema)),
    runConnector: oc
      .meta(access({ capability: 'members.manage' }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/connectors/{connector}/runs',
        description: 'Queues a run of a connector, which covers every record of the workspace'
      })
      .input(workspaceParam.extend({ connector: z.string(), direction: connectorDirectionSchema }))
      .output(connectorRunSchema),
    connectorRun: oc
      .meta(access({ capability: 'members.manage' }))
      .route({ method: 'GET', path: '/workspaces/{workspace}/connector-runs/{run_id}' })
      .input(workspaceParam.extend({ run_id: z.string() }))
      .output(connectorRunSchema),
    suggest: oc
      .meta(editsValue)
      .route({
        method: 'POST',
        path: `${valuePath}/suggestions`,
        description:
          'Asks an AI provider for a value and stores it as a proposal, which does not show until accepted'
      })
      .input(
        address.extend({
          provider: z.string(),
          instructions: z.string().max(2000).optional()
        })
      )
      .output(suggestionSchema),
    suggestStream: oc
      .meta(editsValue)
      .route({
        method: 'POST',
        path: `${valuePath}/suggestions/stream`,
        description:
          'Like `suggest`, as a stream of events: `delta` with the text a provider writes while it works, if it streams, then `done` with the stored proposal'
      })
      .input(
        address.extend({
          provider: z.string(),
          instructions: z.string().max(2000).optional()
        })
      )
      .output(eventIterator(suggestionEventSchema)),
    acceptSuggestion: oc
      .meta(editsValue)
      .route({ method: 'POST', path: `${valuePath}/suggestions/{provider}/accept` })
      .input(
        address.extend({
          provider: z.string(),
          overwrite_stale: z
            .boolean()
            .optional()
            .describe('Accept although the value has changed since it was proposed')
        })
      )
      .output(suggestionSchema),
    rejectSuggestion: oc
      .meta(editsValue)
      .route({ method: 'POST', path: `${valuePath}/suggestions/{provider}/reject` })
      .input(address.extend({ provider: z.string() }))
      .output(suggestionSchema)
  }
};
