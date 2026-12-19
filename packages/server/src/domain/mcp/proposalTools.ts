import { changeRequestStatusSchema } from '@hyllahq/api-types/changeRequestsContract';
import { unscoped } from '@hyllahq/api-types/valuesContract';
import type { McpServer } from '@modelcontextprotocol/server';
import { ORPCError } from '@orpc/server';
import { z } from 'zod';
import { attributeCodes, type ToolContext } from './toolContext';
import { toolResult } from './toolResults';

const value = z
  .union([
    z.string(),
    z.number(),
    z.boolean(),
    z.null(),
    z.array(z.unknown()),
    z.record(z.string(), z.unknown())
  ])
  .describe('Shaped as the attribute type takes it; null removes the value set by hand');

export const registerProposalTools = (server: McpServer, context: ToolContext) => {
  const { workspace, changeRequests } = context;

  server.registerTool(
    'propose_changes',
    {
      description:
        'Proposes new values for one existing record. Nothing changes until a person approves ' +
        'the proposal. A localisable attribute needs a locale; a scopable one may name a ' +
        'channel or a catalog, and without either the value is shared.',
      inputSchema: z.object({
        record_id: z.string(),
        title: z.string().min(1).max(200).describe('Tells the approver what and why'),
        changes: z
          .array(
            z.object({
              attribute: z.string().describe('Attribute code'),
              locale: z.string().default(unscoped),
              catalog: z.string().default(unscoped),
              channel: z.string().default(unscoped),
              value
            })
          )
          .min(1)
          .max(100)
      }),
      annotations: { destructiveHint: false, openWorldHint: false }
    },
    ({ record_id, title, changes }) =>
      toolResult(async () => {
        const { idOf } = await attributeCodes(context);
        const items = changes.map(({ attribute, ...change }) => {
          const attribute_id = idOf.get(attribute);
          if (attribute_id === undefined) {
            throw new ORPCError('BAD_REQUEST', { message: `No attribute '${attribute}'` });
          }
          return { ...change, attribute_id };
        });
        return changeRequests.create({
          workspace,
          entity_id: record_id,
          title,
          items,
          submit: true
        });
      })
  );

  server.registerTool(
    'list_proposals',
    {
      description:
        'The proposals made as this account, most recently changed first, with their status ' +
        'and the comment of the person who decided.',
      inputSchema: z.object({
        status: changeRequestStatusSchema.optional(),
        limit: z.number().int().min(1).max(50).default(20),
        offset: z.number().int().min(0).default(0)
      }),
      annotations: { readOnlyHint: true, openWorldHint: false }
    },
    input => toolResult(() => changeRequests.list({ workspace, mine: 'true', ...input }))
  );

  server.registerTool(
    'get_proposal',
    {
      description: 'A proposal with its values and whether each is still up to date.',
      inputSchema: z.object({ id: z.string() }),
      annotations: { readOnlyHint: true, openWorldHint: false }
    },
    ({ id }) => toolResult(() => changeRequests.get({ workspace, id }))
  );

  server.registerTool(
    'withdraw_proposal',
    {
      description: 'Takes back a proposal of this account that has not been decided.',
      inputSchema: z.object({ id: z.string() }),
      annotations: { destructiveHint: false, openWorldHint: false }
    },
    ({ id }) => toolResult(() => changeRequests.withdraw({ workspace, id }))
  );
};
