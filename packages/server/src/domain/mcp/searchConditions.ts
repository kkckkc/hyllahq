import type { ModelCondition } from '@hyllahq/api-types/modelTransferContract';
import {
  attributeConditionOf,
  type Condition,
  codedConditionSchemas,
  familyConditionSchema,
  MAX_FILTER_CONDITIONS,
  readinessConditionSchema,
  type RecordFilter,
  uncategorizedConditionSchema
} from '@hyllahq/api-types/recordFilter';
import { ORPCError } from '@orpc/server';
import { z } from 'zod';
import { recordFilterFromCodes } from '../modelTransfer/filterCodes';
import type { ToolContext } from './toolContext';

/** The conditions of a record filter, with codes in place of the ids an agent does not know. */
export const searchConditionsSchema = z
  .array(
    z.union([
      attributeConditionOf({ attribute: z.string().describe('Attribute code') }),
      z.discriminatedUnion('field', [
        familyConditionSchema.describe('Family codes of the entity type'),
        z
          .object({
            field: z.literal('category'),
            op: z.enum(['any_of', 'none_of']),
            tree: z.string().describe('Category tree code'),
            values: z.array(z.string()).min(1).describe('Category codes, from search_categories')
          })
          .describe('Placed in one of the categories or one below them'),
        uncategorizedConditionSchema,
        readinessConditionSchema,
        ...codedConditionSchemas
      ])
    ])
  )
  .min(1)
  .max(MAX_FILTER_CONDITIONS);

type SearchConditions = z.infer<typeof searchConditionsSchema>;

const none = (what: string, code: string) =>
  new ORPCError('BAD_REQUEST', { message: `No ${what} '${code}'` });

/** What is looked up once, however many conditions refer to it. */
const once = <T>(load: () => Promise<T>) => {
  let loaded: Promise<T> | undefined;
  return () => {
    loaded ??= load();
    return loaded;
  };
};

/**
 * The filter that asks the same by id. A code that does not exist is refused, as it would otherwise
 * look as if no record matches. That a referenced record is gone is not told, as it may only be out
 * of reach.
 */
export const filterFromConditions = async (
  context: ToolContext,
  entityTypeId: string,
  match: RecordFilter['match'],
  given: SearchConditions
): Promise<RecordFilter> => {
  const { workspace } = context;
  const codes = (load: () => Promise<{ code: string }[]>) =>
    once(async () => new Set((await load()).map(one => one.code)));
  const known = {
    catalog: codes(() => context.catalogs.list({ workspace })),
    channel: codes(() => context.channels.list({ workspace })),
    locale: codes(() => context.locales.list({ workspace })),
    'category tree': codes(() => context.categoryTrees.list({ workspace }))
  };
  const attributes = once(
    async () =>
      new Map(
        (
          await context.attributes.list({
            workspace,
            include_local: 'true',
            include_archived: 'true'
          })
        ).map(one => [one.code, one])
      )
  );
  const families = once(
    async () =>
      new Map(
        (await context.families.list({ workspace, entity_type_id: entityTypeId })).map(one => [
          one.code,
          one.id
        ])
      )
  );
  const trees = new Map<string, Promise<Map<string, string>>>();
  const categoriesOf = (tree: string) => {
    const loaded =
      trees.get(tree) ??
      context.categories
        .list({ workspace, tree })
        .then(list => new Map(list.map(one => [one.code, one.id])));
    trees.set(tree, loaded);
    return loaded;
  };
  const attributeOf = async (code: string) => {
    const attribute = (await attributes()).get(code);
    if (attribute === undefined) throw none('attribute', code);
    return attribute;
  };
  const need = async (what: keyof typeof known, asked: readonly (string | undefined)[]) => {
    for (const code of asked) {
      // '' stands for no locale in particular
      if (code && !(await known[what]()).has(code)) throw none(what, code);
    }
  };
  const ids = {
    attribute: async (code: string) => (await attributeOf(code)).id,
    family: async (code: string) => {
      const id = (await families()).get(code);
      if (id === undefined) throw none('family', code);
      return id;
    }
  };

  const conditions: Condition[] = [];
  for (const condition of given) {
    if ('channel' in condition) await need('channel', [condition.channel]);
    if ('locale' in condition) await need('locale', [condition.locale]);
    if ('tree' in condition) await need('category tree', [condition.tree]);
    if (condition.field === 'catalog') await need('catalog', condition.values);
    if (condition.field === 'category') {
      const { tree, values, ...rest } = condition;
      const categories = await categoriesOf(tree);
      conditions.push({
        ...rest,
        values: values.map(code => {
          const id = categories.get(code);
          if (id === undefined) throw none('category', code);
          return id;
        })
      });
    } else if (condition.field === 'uncategorized' || condition.field === 'readiness') {
      conditions.push(condition);
    } else {
      if (condition.field === 'attribute') {
        const { options } = (await attributeOf(condition.attribute)).config as {
          options?: readonly { code: string }[];
        };
        const asked =
          'values' in condition
            ? condition.values
            : 'value' in condition
              ? [condition.value].flat()
              : [];
        const unknown = asked.find(
          (one): one is string =>
            typeof one === 'string' && options?.some(option => option.code === one) === false
        );
        if (unknown !== undefined) {
          throw none(`option of attribute '${condition.attribute}' with code`, unknown);
        }
      }
      const converted = await recordFilterFromCodes(
        { match, conditions: [condition as ModelCondition] },
        ids
      );
      conditions.push(...converted.conditions);
    }
  }
  return { match, conditions };
};
