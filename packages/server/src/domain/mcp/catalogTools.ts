import { filterTestsOf } from '@hyllahq/api-types/attributeTypes/filterTests';
import { entityStatusSchema } from '@hyllahq/api-types/recordBasics';
import { unscoped } from '@hyllahq/api-types/valuesContract';
import type { McpServer } from '@modelcontextprotocol/server';
import { ORPCError } from '@orpc/server';
import { z } from 'zod';
import { attributeCodes, type ToolContext } from './toolContext';
import { filterFromConditions, searchConditionsSchema } from './searchConditions';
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
        identifier_systems: type.identifier_types,
        families: (await context.families.list({ workspace, entity_type_id: type.id })).map(
          family => ({ id: family.id, code: family.code, label: family.label })
        )
      }))
    ),
    attributes: (await context.attributes.list({ workspace })).map(attribute => ({
      ...essentials(attribute),
      tests: filterTestsOf(attribute.type, attribute.config)
    })),
    locales: (await context.locales.list({ workspace })).map(essentials),
    channels: (await context.channels.list({ workspace })).map(channel => ({
      code: channel.code,
      label: channel.label,
      locales: channel.locale_codes,
      catalog: channel.catalog_code
    })),
    catalogs: (await context.catalogs.list({ workspace })).map(essentials),
    category_trees: (await context.categoryTrees.list({ workspace })).map(essentials)
  };
};

export const registerCatalogTools = (server: McpServer, context: ToolContext) => {
  const { workspace } = context;

  server.registerTool(
    'describe_model',
    {
      description:
        'The entity types with their families and identifier systems, attributes (with type, ' +
        'options and the tests search_records can put to them), locales, channels, catalogs and ' +
        'category trees of the workspace. Read it first: other tools use these codes.',
      inputSchema: z.object({}),
      annotations: readOnly
    },
    () => toolResult(() => describeModel(context))
  );

  server.registerTool(
    'search_categories',
    {
      description:
        'Finds categories of a tree by a part of their name, with their code and path, to use in ' +
        'the conditions of search_records.',
      inputSchema: z.object({
        tree: z.string().describe('Category tree code'),
        query: z.string().min(1).max(200),
        limit: z.number().int().min(1).max(100).default(25)
      }),
      annotations: readOnly
    },
    ({ tree, query, limit }) =>
      toolResult(async () =>
        (await context.categories.search({ workspace, tree, query, limit })).map(
          ({ code, label, path }) => ({ code, label, path })
        )
      )
  );

  server.registerTool(
    'search_records',
    {
      description:
        'Finds records. With `entity_type` it pages through the root records of that type, with ' +
        'or without `query`. Without it, `query` searches all types, variants included. ' +
        'With `entity_type`, `conditions` narrow it, all of which must hold, or any with ' +
        '`match`. A record matches when it or a variant matches. `none_of`, `not_equals`, ' +
        '`not_contains`, `at_most` and ' +
        '`is_empty` are exact opposites: they hold when neither the record nor a variant ' +
        'matches, also when there is no value. describe_model lists the `tests` each attribute ' +
        'takes as `op`; the limits of a `range` are included, and those of a measurement are in ' +
        'its base unit. Active records in two families without a brand: [{"field":"status",' +
        '"op":"any_of","values":["active"]},{"field":"family","op":"any_of","values":["shoes",' +
        '"boots"]},{"field":"attribute","attribute":"brand","op":"is_empty"}]',
      inputSchema: z.object({
        query: z.string().optional().describe('Text value, external identifier or id'),
        entity_type: z.string().optional().describe('Entity type code'),
        status: entityStatusSchema.optional().describe('Needs entity_type'),
        catalog: z.string().optional().describe('Catalog code; needs entity_type'),
        conditions: searchConditionsSchema.optional().describe('Needs entity_type'),
        match: z
          .enum(['all', 'any'])
          .default('all')
          .describe('With `any`, give everything as conditions: no query, status or catalog'),
        limit: z.number().int().min(1).max(50).default(20),
        offset: z.number().int().min(0).default(0).describe('Needs entity_type')
      }),
      annotations: readOnly
    },
    ({ query, entity_type, status, catalog, conditions, match, limit, offset }) =>
      toolResult(async () => {
        if (entity_type === undefined) {
          if (
            query === undefined ||
            status !== undefined ||
            catalog !== undefined ||
            conditions !== undefined ||
            offset > 0
          ) {
            throw new ORPCError('BAD_REQUEST', {
              message:
                'Without entity_type, give a query and no status, catalog, conditions or offset'
            });
          }
          return context.entities.quickSearch({ workspace, q: query, limit: Math.min(limit, 20) });
        }
        if (match === 'any' && [query, status, catalog].some(one => one !== undefined)) {
          throw new ORPCError('BAD_REQUEST', {
            message: 'With match any, give query, status and catalog as conditions'
          });
        }
        const type = await entityTypeId(context, entity_type);
        const op = 'any_of' as const;
        const asked =
          conditions === undefined
            ? { q: query, status, catalog }
            : {
                record_filter: JSON.stringify(
                  await filterFromConditions(context, type, match, [
                    ...conditions,
                    ...(query ? [{ field: 'text' as const, text: query }] : []),
                    ...(status ? [{ field: 'status' as const, op, values: [status] }] : []),
                    ...(catalog ? [{ field: 'catalog' as const, op, values: [catalog] }] : [])
                  ])
                )
              };
        const result = await context.entities.search({
          workspace,
          entity_type_id: type,
          ...asked,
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
