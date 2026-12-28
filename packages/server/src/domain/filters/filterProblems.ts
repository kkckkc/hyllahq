import { AttributeValueError } from '@hyllahq/api-types/attributeTypes/definition';
import { acceptsTest } from '@hyllahq/api-types/attributeTypes/filterTests';
import { findAttributeType } from '@hyllahq/api-types/attributeTypes/registry';
import { defaultSearchEntries } from '@hyllahq/api-types/attributeTypes/values';
import type { FilterProblem } from '@hyllahq/api-types/categoriesContract';
import {
  type AttributeCondition,
  type Condition,
  isEmptyValue,
  isNegative,
  type RecordFilter
} from '@hyllahq/api-types/recordFilter';
import { ORPCError } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import type { AttributeDb } from '../attributes/db/attributesDatabase';
import type { IndexedValue, SearchCondition, SearchFilter } from '../entities/db/entitiesDatabase';
import { MAX_KEY_LENGTH } from '../values/searchValues';

type Problem = FilterProblem['kind'];

/** Reads each kind of thing conditions refer to once, and only when one does. */
const referencesOf = (db: DatabaseAdapter, workspace: string) => {
  const once = <T>(load: () => Promise<T>) => {
    let loaded: Promise<T> | undefined;
    return () => {
      loaded ??= load();
      return loaded;
    };
  };
  const codes = (load: () => Promise<{ code: string }[]>) =>
    once(async () => new Set((await load()).map(one => one.code)));
  return {
    attributes: once(
      async () =>
        new Map(
          (await db.attributes.listAttributes(workspace, true)).map(one => [one.id, one] as const)
        )
    ),
    families: once(
      async () => new Set((await db.entities.listFamilies(workspace)).map(one => one.id))
    ),
    identifiers: codes(() => db.entities.listIdentifierTypes(workspace)),
    trees: codes(() => db.categories.listTrees(workspace)),
    catalogs: codes(() => db.catalogs.listCatalogs(workspace)),
    channels: codes(() => db.locales.listChannels(workspace)),
    locales: codes(() => db.locales.listLocales(workspace))
  };
};

type References = ReturnType<typeof referencesOf>;

/** What the search index holds of a value that must be equal, or why it cannot be looked up. */
const indexedValue = (attribute: AttributeDb, value: unknown): IndexedValue | Problem => {
  const type = findAttributeType(attribute.type);
  if (type === undefined) return 'missing';
  if (isEmptyValue(value)) return 'unsupported';
  try {
    const { config } = attribute;
    // Only what the value is counts, not whether it could be written now
    const valid = type.validate(value, config, { previous: value, rule: () => {} });
    const canonical = type.normalise(valid, config);
    const number = type.number?.(canonical, config) ?? null;
    const keys = (type.searchEntries ?? defaultSearchEntries)(canonical, number).flatMap(
      ({ key }) => key ?? []
    );
    return keys.some(key => key.length > MAX_KEY_LENGTH)
      ? 'unsupported'
      : { keys: [...new Set(keys)], number, list: Array.isArray(canonical) };
  } catch (error) {
    if (error instanceof AttributeValueError) return 'unsupported';
    throw error;
  }
};

const optionCodes = (attribute: AttributeDb) => {
  const { options } = attribute.config as { options?: readonly { code: string }[] };
  return options === undefined ? null : new Set(options.map(option => option.code));
};

const attributeProblem = async (
  db: DatabaseAdapter,
  workspace: string,
  references: References,
  condition: AttributeCondition
): Promise<Problem | null> => {
  const attribute = (await references.attributes()).get(condition.attribute_id);
  if (attribute === undefined) return 'missing';
  const tested = condition.op !== 'is_empty' && condition.op !== 'is_not_empty';
  if (tested && findAttributeType(attribute.type) === undefined) return 'missing';
  if (condition.locale !== undefined && !(await references.locales()).has(condition.locale)) {
    return 'missing';
  }
  if (condition.channel !== undefined && !(await references.channels()).has(condition.channel)) {
    return 'missing';
  }
  if (!acceptsTest(attribute.type, condition.op)) {
    // Filters from before there were tests asked this of any type, and mostly matched nothing
    return condition.op === 'any_of' || condition.op === 'range' ? null : 'unsupported';
  }
  const given =
    'values' in condition ? condition.values : 'value' in condition ? [condition.value].flat() : [];
  const texts = given.filter((one): one is string => typeof one === 'string');
  if (texts.length > 0) {
    const options = optionCodes(attribute);
    if (options !== null && texts.some(code => !options.has(code))) return 'missing';
    if (attribute.type === 'entity_reference') {
      const ids = [...new Set(texts)];
      if ((await db.entities.getEntities(workspace, ids)).length < ids.length) return 'missing';
    }
  }
  if (condition.op === 'equals' || condition.op === 'not_equals') {
    const indexed = indexedValue(attribute, condition.value);
    return typeof indexed === 'string' ? indexed : null;
  }
  return null;
};

const problemOf = async (
  db: DatabaseAdapter,
  workspace: string,
  references: References,
  condition: Condition
): Promise<Problem | null> => {
  const missingIf = (missing: boolean) => (missing ? 'missing' : null);
  const lacks = (known: ReadonlySet<string>, asked: readonly string[]) =>
    missingIf(asked.some(one => !known.has(one)));
  switch (condition.field) {
    case 'attribute':
      return attributeProblem(db, workspace, references, condition);
    case 'family':
      return lacks(await references.families(), condition.values);
    case 'category': {
      const found = await Promise.all(
        condition.values.map(id => db.categories.getCategory(workspace, id))
      );
      return missingIf(found.includes(null));
    }
    case 'uncategorized':
      return lacks(await references.trees(), [condition.tree]);
    case 'catalog':
      return lacks(await references.catalogs(), condition.values);
    case 'channel':
      return lacks(await references.channels(), [condition.channel]);
    case 'identifier':
      // Records can have an identifier in a system without a type; lacking one then says nothing
      return condition.op === 'is_empty'
        ? lacks(await references.identifiers(), [condition.system])
        : null;
    case 'outdated':
      return lacks(await references.locales(), [condition.locale]);
    case 'completeness':
    case 'readiness':
    case 'signal': {
      const { channel, locale = '' } = condition;
      return (
        lacks(await references.channels(), [channel]) ??
        (locale === '' ? null : lacks(await references.locales(), [locale]))
      );
    }
    case 'status':
    case 'text':
      return null;
  }
};

const problemsWith = async (
  db: DatabaseAdapter,
  workspace: string,
  references: References,
  { conditions }: RecordFilter
) => {
  const problems: FilterProblem[] = [];
  for (const [index, condition] of conditions.entries()) {
    const kind = await problemOf(db, workspace, references, condition);
    if (kind !== null) problems.push({ condition: index, kind });
  }
  return problems;
};

/** The conditions that refer to something that is gone, or ask what cannot be asked. */
export const filterProblems = (db: DatabaseAdapter, workspace: string, filter: RecordFilter) =>
  problemsWith(db, workspace, referencesOf(db, workspace), filter);

/** Refuses to save a filter with a condition that cannot be used. */
export const requireWorkingFilter = async (
  db: DatabaseAdapter,
  workspace: string,
  filter: RecordFilter
) => {
  const [problem] = await filterProblems(db, workspace, filter);
  if (problem === undefined) return;
  throw new ORPCError('BAD_REQUEST', {
    message:
      problem.kind === 'missing'
        ? `Condition ${problem.condition + 1} refers to something that does not exist`
        : `Condition ${problem.condition + 1} tests its attribute in a way it cannot be tested`
  });
};

const refuseUnsupported = (problems: readonly FilterProblem[]) => {
  const unsupported = problems.find(({ kind }) => kind === 'unsupported');
  if (unsupported === undefined) return;
  throw new ORPCError('BAD_REQUEST', {
    message: `Condition ${unsupported.condition + 1} tests its attribute in a way it cannot be tested`
  });
};

/** Refuses a filter that asks of an attribute what its type cannot be asked. */
export const requireSupported = async (
  db: DatabaseAdapter,
  workspace: string,
  filter: RecordFilter
) => refuseUnsupported(await filterProblems(db, workspace, filter));

type WholeValue = Extract<Condition, { op: 'equals' | 'not_equals' }>;

const isWholeValue = (condition: Condition): condition is WholeValue =>
  condition.field === 'attribute' && (condition.op === 'equals' || condition.op === 'not_equals');

/**
 * The filter as the search looks it up. What refers to something that is gone never lets more
 * records in: a condition that asks for the opposite of it then holds for none.
 */
export const searchFilterOf = async (
  db: DatabaseAdapter,
  workspace: string,
  filter: RecordFilter
): Promise<SearchFilter> => {
  const references = referencesOf(db, workspace);
  const problems = await problemsWith(db, workspace, references, filter);
  refuseUnsupported(problems);
  const broken = new Set(problems.map(({ condition }) => condition));
  const conditions: SearchCondition[] = [];
  for (const [index, condition] of filter.conditions.entries()) {
    if (broken.has(index) && isNegative(condition)) {
      conditions.push({ field: 'never' });
    } else if (isWholeValue(condition)) {
      const { op, attribute_id, locale, channel, value } = condition;
      const attribute = (await references.attributes()).get(attribute_id);
      const indexed = attribute === undefined ? 'missing' : indexedValue(attribute, value);
      conditions.push(
        typeof indexed === 'string'
          ? { field: 'never' }
          : { field: 'attribute', op, attribute_id, locale, channel, indexed }
      );
    } else {
      conditions.push(condition as Exclude<Condition, WholeValue>);
    }
  }
  return { match: filter.match, conditions };
};
