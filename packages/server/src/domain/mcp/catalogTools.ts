import { entityStatusSchema } from '@hyllahq/api-types/entitiesContract';
import { unscoped } from '@hyllahq/api-types/valuesContract';
import type { McpServer } from '@modelcontextprotocol/server';
import { ORPCError } from '@orpc/server';
import { z } from 'zod';
import { attributeCodes, type ToolContext } from './toolContext';
import { toolResult } from './toolResults';

const MAX_VARIANTS = 100;
const readOnly = { readOnlyHint: true, openWorldHint: false };

/** Leaves out what only says when and where something was stored. */
const essentials = <T extends object>(item: T) => {
  const {
    workspace: _workspace,
    created_at: _created,
    updated_at: _updated,
    ...rest
  } = item as T & { workspace?: unknown; created_at?: unknown; updated_at?: unknown };
  return rest;
};

const entityTypeId = async ({ entityTypes, workspace }: ToolContext, code: string) => {
  const type = (await entityTypes.list({ workspace })).find(item => item.code === code);
  if (!type) throw new ORPCError('NOT_FOUND', { message: `No entity type '${code}'` });
  return type.id;
};

const describeModel = async (context: ToolContext) => {
  const { workspace } = context;
  const types = await context.entityTypes.list({ workspace });
  return {
    entity_types: await Promise.all(
      types.map(async type => ({
        code: type.code,
        label: type.label,
        families: (await context.families.list({ workspace, entity_type_id: type.id })).map(
          family => ({ id: family.id, code: family.code, label: family.label })
        )
      }))
    ),
    attributes: (await context.attributes.list({ workspace })).map(essentials),
    locales: (await context.locales.list({ workspace })).map(essentials),
    channels: (await context.channels.list({ workspace })).map(channel => ({
      code: channel.code,
      label: channel.label,
      locales: channel.locale_codes,
      catalog: channel.catalog_code
    })),
    category_trees: (await context.categoryTrees.list({ workspace })).map(essentials)
  };
};

export const registerCatalogTools = (server: McpServer, context: ToolContext) => {
  const { workspace } = context;

  server.registerTool(
    'describe_model',
    {
      description:
        'The entity types, families, attributes (with type and options), locales, channels and ' +
        'category trees of the workspace. Read it first: other tools use these codes.',
      inputSchema: z.object({}),
      annotations: readOnly
    },
    () => toolResult(() => describeModel(context))
  );

  server.registerTool(
    'search_records',
    {
      description:
        'Finds records. With `entity_type` it pages through the root records of that type, with ' +
        'or without `query`. Without it, `query` searches all types, variants included.',
      inputSchema: z.object({
        query: z.string().optional().describe('Text value, external identifier or id'),
        entity_type: z.string().optional().describe('Entity type code'),
        status: entityStatusSchema.optional().describe('Needs entity_type'),
        catalog: z.string().optional().describe('Catalog code; needs entity_type'),
        limit: z.number().int().min(1).max(50).default(20),
        offset: z.number().int().min(0).default(0).describe('Needs entity_type')
      }),
      annotations: readOnly
    },
    ({ query, entity_type, status, catalog, limit, offset }) =>
      toolResult(async () => {
        if (entity_type === undefined) {
          if (query === undefined || status !== undefined || catalog !== undefined || offset > 0) {
            throw new ORPCError('BAD_REQUEST', {
              message: 'Without entity_type, give a query and no status, catalog or offset'
            });
          }
          return context.entities.quickSearch({ workspace, q: query, limit: Math.min(limit, 20) });
        }
        const result = await context.entities.search({
          workspace,
          entity_type_id: await entityTypeId(context, entity_type),
          q: query,
          status,
          catalog,
          limit,
          offset
        });
        const { codeOf } = await attributeCodes(context);
        return {
          total: result.total,
          items: result.items.map(item => ({
            id: item.entity.id,
            title: item.title,
            family: item.family_label,
            status: item.entity.status,
            values: Object.fromEntries(
              Object.entries(item.values).map(([id, value]) => [codeOf.get(id) ?? id, value])
            )
          }))
        };
      })
  );

  server.registerTool(
    'get_record',
    {
      description:
        'One record, found by id or by external identifier: its values as they resolve for a ' +
        'locale and a channel or catalog (inherited ones included), the values it sets itself in every ' +
        `locale, its identifiers and its variants. '${unscoped}' means not scoped.`,
      inputSchema: z.object({
        id: z.string().optional(),
        identifier: z
          .object({ system: z.string().min(1), id: z.string().min(1) })
          .optional()
          .describe('Such as {"system": "gtin", "id": "..."}; used when id is left out'),
        locale: z.string().default(unscoped).describe('Needed to see localised values'),
        catalog: z
          .string()
          .default(unscoped)
          .describe('Not with a channel, which shows the content of its catalog'),
        channel: z.string().default(unscoped)
      }),
      annotations: readOnly
    },
    ({ id, identifier, locale, catalog, channel }) =>
      toolResult(async () => {
        const match = id !== undefined ? { id } : identifier && { identifier };
        if (!match) {
          throw new ORPCError('BAD_REQUEST', { message: 'Give an id or an identifier' });
        }
        const [record] = (await context.records.lookup({ workspace, match: [match] })).items;
        if (!record) throw new ORPCError('NOT_FOUND', { message: 'Record not found' });
        const { codeOf } = await attributeCodes(context);
        const attribute = (attributeId: string) => codeOf.get(attributeId) ?? attributeId;
        const resolved = await context.values.list({
          workspace,
          id: record.id,
          locale,
          catalog,
          channel
        });
        const tree = await context.entities.tree({ workspace, id: record.id });
        const { values: own = [], ...entity } = record;
        return {
          record: essentials(entity),
          values: resolved.map(value => ({
            attribute: attribute(value.attribute_id),
            value: value.value,
            inherited: value.inherited,
            fallback_locale: value.fallback?.locale,
            outdated: value.outdated
          })),
          own_values: own.map(value => ({
            attribute: attribute(value.attribute_id),
            locale: value.locale,
            catalog: value.catalog,
            channel: value.channel,
            value: value.value
          })),
          variant_count: tree.items.length - 1,
          variants: tree.items.slice(0, MAX_VARIANTS).map(item => ({
            id: item.id,
            parent_id: item.parent_id,
            status: item.status,
            title: item.title
          }))
        };
      })
  );
};
