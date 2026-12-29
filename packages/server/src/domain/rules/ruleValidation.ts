import { mayWrite } from '@hyllahq/api-types/attributeOwnership';
import { AttributeValueError } from '@hyllahq/api-types/attributeTypes/definition';
import { findAttributeType } from '@hyllahq/api-types/attributeTypes/registry';
import { parseTemplate, referencesOf, TemplateError } from '@hyllahq/api-types/channelTemplate';
import { isUnitInFamily, type MeasurementFamily } from '@hyllahq/api-types/measurementUnits';
import {
  FormulaError,
  type FormulaInput,
  formulaInputs,
  parseFormula
} from '@hyllahq/api-types/ruleFormula';
import { canMap, lookedUp, pairKey, pairSourceOf } from '@hyllahq/api-types/ruleMap';
import { type RuleAction, ruleTestsOf } from '@hyllahq/api-types/rulesContract';
import { referenceMessage, referenceProblem } from '@hyllahq/api-types/templateInputs';
import { unscoped } from '@hyllahq/api-types/valuesContract';
import type { DatabaseAdapter } from '../../db/database';
import { listRules } from '../../plugins/extensions';
import { policyOf } from '../attributes/attributePolicy';
import type { AttributeDb } from '../attributes/db/attributesDatabase';
import { numericBound } from '../entities/db/entitiesDatabase';
import { catalogFollowingDefaults } from '../filters/criteriaGraph';
import { filterProblems } from '../filters/filterProblems';
import { parseForAttribute, ValueError } from '../values/valueService';
import type { RuleDb, RuleDefinition } from './db/rulesDatabase';
import { type AttributeCondition, isEmptyValue } from '@hyllahq/api-types/recordFilter';
import { filtersOf } from './ruleChecks';
import { mutuallyExclusive } from './ruleConditions';
import { familiesAskedFor } from './ruleFamilies';
import {
  addressKey,
  type RuleUnit,
  ruleSource,
  unitsInCycles,
  unitsOfAction,
  unitsOfPluginRule,
  unitsOfRule
} from './ruleUnits';

const TEMPLATE_TARGETS = ['text', 'rich_text'];
const CALCULATED_TARGETS = ['number', 'measurement', 'price'];
const CURRENCY = /^[A-Z]{3}$/;

type Scopes = { locales: Set<string>; channels: Set<string>; catalogs: Set<string> };

/** Why the locales or channels do not fit an attribute that does or does not vary by them. */
const scopeProblem = (
  codes: readonly string[],
  varies: boolean,
  known: Set<string>,
  kind: 'locale' | 'channel',
  attribute: AttributeDb
) => {
  if (!varies) {
    return codes.length === 1 && codes[0] === unscoped
      ? null
      : `Attribute '${attribute.code}' does not vary by ${kind}`;
  }
  if (codes.includes(unscoped)) {
    return `Attribute '${attribute.code}' varies by ${kind}; choose which`;
  }
  const missing = codes.find(code => !known.has(code));
  return missing === undefined
    ? null
    : `${kind === 'locale' ? 'Locale' : 'Channel'} '${missing}' not found`;
};

/** Why an input of a template, formula or condition cannot be read at every address of the target. */
const inputScopeProblem = (input: AttributeDb, target: AttributeDb) =>
  (input.localizable && !target.localizable) || (input.scopable && !target.scopable)
    ? `Attribute '${input.code}' varies by locale or channel, and '${target.code}' does not`
    : null;

/** Why a copy that names no locale or channel cannot read the one written. */
const followProblem = (
  from: AttributeDb,
  fromVaries: boolean,
  target: AttributeDb,
  targetVaries: boolean,
  kind: 'locale' | 'channel'
) =>
  fromVaries && !targetVaries
    ? `Attribute '${from.code}' varies by ${kind}, and '${target.code}' does not; choose the ${kind} to copy from`
    : null;

/** Why the target does not take the currency a calculation names, or its lack of one. */
const currencyProblem = (currency: string | undefined, target: AttributeDb) => {
  if (target.type !== 'price') {
    return currency === undefined
      ? null
      : `Attribute '${target.code}' is not a price and takes no currency`;
  }
  if (currency === undefined) {
    return `Attribute '${target.code}' is a price; choose the currency to write`;
  }
  const { currencies } = target.config as { currencies?: string[] };
  return currencies && !currencies.includes(currency)
    ? `Attribute '${target.code}' does not accept prices in ${currency}`
    : null;
};

/** Why a formula cannot be worked out for the target, or null when it can. */
const formulaProblem = (
  { formula, currency }: Extract<RuleAction, { kind: 'calculate' }>,
  target: AttributeDb,
  attributes: readonly AttributeDb[]
): string | null => {
  if (!CALCULATED_TARGETS.includes(target.type)) {
    return 'A calculation can only write a number, a measurement or a price';
  }
  const refused = currencyProblem(currency, target);
  if (refused !== null) return refused;
  let inputs: FormulaInput[];
  try {
    inputs = formulaInputs(parseFormula(formula));
  } catch (error) {
    if (!(error instanceof FormulaError)) throw error;
    return error.message;
  }
  for (const { code, qualifier } of inputs) {
    const input = attributes.find(attribute => attribute.code === code && !attribute.archived);
    if (!input) return `Attribute '${code}' not found`;
    if (input.type === 'number') {
      if (qualifier !== undefined) return `{${code}} is a number and takes no unit or currency`;
    } else if (input.type === 'measurement') {
      const { family } = input.config as { family: MeasurementFamily };
      if (qualifier !== undefined && !isUnitInFamily(family, qualifier)) {
        return `'${qualifier}' is not a ${family} unit, as {${code}} needs`;
      }
    } else if (input.type === 'price') {
      if (qualifier === undefined || !CURRENCY.test(qualifier)) {
        return `{${code}} is a price; name the currency, such as {${code}:EUR}`;
      }
    } else {
      return `Attribute '${code}' is not a number, measurement or price`;
    }
    const problem = inputScopeProblem(input, target);
    if (problem !== null) return problem;
  }
  return null;
};

/** Why the one attribute of a copy or a table cannot be read at every address of the target. */
const sourceScopeProblem = (
  { locale, channel }: Extract<RuleAction, { from: unknown }>['from'],
  from: AttributeDb,
  target: AttributeDb,
  scopes: Scopes
) =>
  (locale === undefined
    ? followProblem(from, from.localizable, target, target.localizable, 'locale')
    : scopeProblem([locale], from.localizable, scopes.locales, 'locale', from)) ??
  (channel === undefined
    ? followProblem(from, from.scopable, target, target.scopable, 'channel')
    : scopeProblem([channel], from.scopable, scopes.channels, 'channel', from));

/** What the attribute has against a value a rule would write, or null when it takes it. */
const refusalOf = async (
  db: DatabaseAdapter,
  workspace: string,
  attribute: AttributeDb,
  value: unknown
): Promise<string | null> => {
  try {
    await parseForAttribute(db, workspace, attribute, value);
    return null;
  } catch (error) {
    if (!(error instanceof ValueError || error instanceof AttributeValueError)) throw error;
    return error.message;
  }
};

/** Why a default cannot be set, or null when it can. */
const defaultProblem = async (
  db: DatabaseAdapter,
  workspace: string,
  { value, values }: Extract<RuleAction, { kind: 'default' }>,
  target: AttributeDb,
  locales: readonly string[]
): Promise<string | null> => {
  if (values === undefined) {
    const refused = await refusalOf(db, workspace, target, value);
    return refused === null ? null : `The default value is not accepted: ${refused}`;
  }
  if (value !== undefined) return 'Give one default value, or one for each locale, and not both';
  if (!target.localizable) return `Attribute '${target.code}' does not vary by locale`;
  if (Object.keys(values).length === 0) return 'Give the default value of at least one locale';
  for (const [locale, one] of Object.entries(values)) {
    if (!locales.includes(locale)) {
      return `There is a default value for '${locale}', which the rule is not for`;
    }
    const refused = await refusalOf(db, workspace, target, one);
    if (refused !== null) return `The default value for '${locale}' is not accepted: ${refused}`;
  }
  return null;
};

/** What a value on the left side of a table is refused for. Retired options can still be there. */
const pairSourceProblem = (from: unknown, source: AttributeDb): string | null => {
  const { type, config } = pairSourceOf(source);
  if (Array.isArray(from) || lookedUp(from).length === 0) return 'give the value to look up';
  try {
    findAttributeType(type)?.validate(from, config, { previous: from, rule: () => {} });
    return null;
  } catch (error) {
    if (!(error instanceof AttributeValueError)) throw error;
    return error.message;
  }
};

/** Why a table cannot turn values of the one attribute into values of the other, or null. */
const pairsProblem = async (
  db: DatabaseAdapter,
  workspace: string,
  { pairs, otherwise }: Extract<RuleAction, { kind: 'map' }>,
  source: AttributeDb,
  target: AttributeDb
): Promise<string | null> => {
  if (!canMap(source.type, target.type)) {
    return source.type === 'multi_select' && target.type !== 'multi_select'
      ? `'${source.code}' is a multi-select, which a table can only turn into another multi-select`
      : `A table cannot turn '${source.code}' into '${target.code}': one of them has a type it does not take`;
  }
  const targetProblem = async (value: unknown) =>
    isEmptyValue(value) ? 'give the value to write' : refusalOf(db, workspace, target, value);
  const seen = new Map<string, number>();
  for (const [index, { from, to }] of pairs.entries()) {
    const refused = pairSourceProblem(from, source) ?? (await targetProblem(to));
    if (refused !== null) return `Pair ${index + 1}: ${refused}`;
    const first = seen.get(pairKey(from));
    if (first !== undefined) return `Pair ${index + 1}: pair ${first + 1} is for '${from}' too`;
    seen.set(pairKey(from), index);
  }
  if (otherwise === undefined) return null;
  const refused = await targetProblem(otherwise);
  return refused === null ? null : `The value for the rest is not accepted: ${refused}`;
};

const actionProblem = async (
  db: DatabaseAdapter,
  workspace: string,
  action: RuleAction,
  target: AttributeDb,
  attributes: readonly AttributeDb[],
  scopes: Scopes,
  locales: readonly string[]
): Promise<string | null> => {
  if (action.kind === 'default') {
    return defaultProblem(db, workspace, action, target, locales);
  }

  if (action.kind === 'map') {
    const from = attributes.find(attribute => attribute.id === action.from.attribute_id);
    if (!from || from.archived) return 'The attribute to look up is gone or archived';
    return (
      sourceScopeProblem(action.from, from, target, scopes) ??
      (await pairsProblem(db, workspace, action, from, target))
    );
  }

  if (action.kind === 'copy') {
    const from = attributes.find(attribute => attribute.id === action.from.attribute_id);
    if (!from || from.archived) return 'The attribute to copy from is gone or archived';
    if (from.type !== target.type) {
      return `Attributes '${from.code}' and '${target.code}' are of different types`;
    }
    return sourceScopeProblem(action.from, from, target, scopes);
  }

  if (action.kind === 'calculate') return formulaProblem(action, target, attributes);

  if (!TEMPLATE_TARGETS.includes(target.type)) return 'A template can only write text';
  let references: ReturnType<typeof referencesOf>;
  try {
    references = referencesOf(parseTemplate(action.template));
  } catch (error) {
    if (!(error instanceof TemplateError)) throw error;
    return error.message;
  }
  for (const { ref, joined } of references) {
    const { code } = ref;
    const input = attributes.find(attribute => attribute.code === code && !attribute.archived);
    if (!input) return `Attribute '${code}' not found`;
    const unreadable = referenceProblem(ref, input, joined);
    if (unreadable !== null) return referenceMessage(unreadable, ref);
    const problem = inputScopeProblem(input, target);
    if (problem !== null) return problem;
  }
  return null;
};

/** Why the values a condition lists, or its limits, are not ones the attribute can be held against. */
const valuesProblem = async (
  db: DatabaseAdapter,
  workspace: string,
  condition: AttributeCondition,
  attribute: AttributeDb
): Promise<string | null> => {
  if (condition.op === 'any_of' || condition.op === 'none_of') {
    if (condition.values.length === 0) return `Give the values of '${attribute.code}' to look for`;
    const known =
      attribute.type !== 'boolean' ||
      condition.values.every(value => value === 'true' || value === 'false');
    const problems = await filterProblems(db, workspace, { match: 'all', conditions: [condition] });
    return known && problems.length === 0
      ? null
      : `A value of the condition on '${attribute.code}' does not exist`;
  }
  if (condition.op !== 'range') return null;
  const type = findAttributeType(attribute.type);
  for (const bound of [condition.min, condition.max]) {
    if (bound === undefined) continue;
    if (type?.number) {
      if (numericBound(bound) !== null) continue;
      return `The limits of the condition on '${attribute.code}' must be numbers`;
    }
    try {
      type?.validate(bound, attribute.config, { previous: bound, rule: () => {} });
    } catch (error) {
      if (!(error instanceof AttributeValueError)) throw error;
      return `A limit of the condition on '${attribute.code}' is not accepted: ${error.message}`;
    }
  }
  return null;
};

/** Why a condition cannot be read at every address of the target, or null when all can. */
const conditionScopeProblem = (
  { record_filter }: RuleDefinition,
  target: AttributeDb,
  attributes: readonly AttributeDb[]
): string | null => {
  for (const condition of record_filter.conditions) {
    if (condition.field === 'family') continue;
    const attribute = attributes.find(({ id }) => id === condition.attribute_id);
    const problem = attribute ? inputScopeProblem(attribute, target) : null;
    if (problem !== null) return problem;
  }
  return null;
};

/** All conditions of a rule: on which records it is about and, for a check, on what must hold. */
const conditionsOf = (definition: RuleDefinition) =>
  filtersOf(definition).flatMap(({ conditions }) => conditions);

/** Why a check cannot be judged in the locales and channels it names, or null when it can. */
const checkScopeProblem = (
  definition: RuleDefinition,
  attributes: readonly AttributeDb[],
  scopes: Scopes
): string | null => {
  const read = conditionsOf(definition).flatMap(condition =>
    condition.field === 'attribute'
      ? (attributes.find(({ id }) => id === condition.attribute_id) ?? [])
      : []
  );
  const { locales, channels } = definition;
  const localized = read.find(({ localizable }) => localizable);
  if (localized) {
    const problem = scopeProblem(locales, true, scopes.locales, 'locale', localized);
    if (problem !== null) return problem;
  } else if (locales.length !== 1 || locales[0] !== unscoped) {
    return 'Nothing the check reads varies by locale';
  }
  const missing = channels.find(code => !scopes.channels.has(code));
  return missing === undefined ? null : `Channel '${missing}' not found`;
};

/** Every attribute can be tested for being empty or not. */
const EMPTINESS_TESTS = 2;

/** Why a condition cannot be tested, whatever is written, or null when all can. */
const conditionProblem = async (
  db: DatabaseAdapter,
  rule: RuleDb,
  attributes: readonly AttributeDb[]
): Promise<string | null> => {
  for (const condition of conditionsOf(rule.definition)) {
    if (condition.field === 'family') continue;
    const attribute = attributes.find(candidate => candidate.id === condition.attribute_id);
    if (!attribute || attribute.archived) return 'The attribute of a condition is gone or archived';
    const tests = ruleTestsOf(attribute.type);
    if (!tests.includes(condition.op)) {
      return tests.length > EMPTINESS_TESTS
        ? `Attribute '${attribute.code}' cannot be tested like this`
        : `Attribute '${attribute.code}' can only be tested for being empty`;
    }
    if (condition.op !== 'equals' && condition.op !== 'not_equals') {
      const refused = await valuesProblem(db, rule.workspace_id, condition, attribute);
      if (refused !== null) return refused;
      continue;
    }
    if (isEmptyValue(condition.value)) {
      return `Give the value '${attribute.code}' ${condition.op === 'equals' ? 'must' : 'must not'} have`;
    }
    try {
      await parseForAttribute(db, rule.workspace_id, attribute, condition.value);
    } catch (error) {
      if (!(error instanceof ValueError || error instanceof AttributeValueError)) throw error;
      return `The value of the condition on '${attribute.code}' is not accepted: ${error.message}`;
    }
  }
  return null;
};

/** Why the families the rule asks about cannot be, or null when all can. */
const familyProblem = async (db: DatabaseAdapter, rule: RuleDb): Promise<string | null> => {
  for (const condition of conditionsOf(rule.definition)) {
    if (condition.field !== 'family') continue;
    for (const id of condition.values) {
      const family = await db.entities.getFamily(rule.workspace_id, id);
      if (!family) return 'A family of the rule is gone';
      if (family.entity_type_id !== rule.entity_type_id) {
        return 'A family of the rule does not belong to the entity type';
      }
    }
  }
  return null;
};

/** Why the locales and channels of the rule are not those of what it writes. */
const ruleScopeProblem = (
  { locales, channels, catalogs, actions }: RuleDefinition,
  attributes: readonly AttributeDb[],
  scopes: Scopes
): string | null => {
  // Those that are archived count, so that the others are not blamed for the scopes they needed
  const targets = actions.flatMap(
    ({ attribute_id }) => attributes.find(({ id }) => id === attribute_id) ?? []
  );
  const problemOf = (
    codes: readonly string[],
    varies: 'localizable' | 'scopable',
    known: Set<string>,
    kind: 'locale' | 'channel'
  ) => {
    // One that varies decides, as the others are written once. One that is gone may have varied
    const target =
      targets.find(attribute => attribute[varies]) ??
      (targets.length === actions.length ? targets[0] : undefined);
    return target ? scopeProblem(codes, target[varies], known, kind, target) : null;
  };
  const refused = problemOf(locales, 'localizable', scopes.locales, 'locale');
  if (refused !== null) return refused;
  if (!catalogs) return problemOf(channels, 'scopable', scopes.channels, 'channel');
  const missing = catalogs.find(code => !scopes.catalogs.has(code));
  return missing === undefined ? null : `Catalog '${missing}' not found`;
};

const keysOf = (units: readonly RuleUnit[]) => new Set(units.map(unit => addressKey(unit.target)));

/** What the actions of a rule can clash with: each other, the other active rules and plugins. */
const loadClashes = async (
  db: DatabaseAdapter,
  rule: RuleDb,
  attributes: readonly AttributeDb[]
) => {
  const { actions, record_filter } = rule.definition;
  // Rules that are not active write nothing, and neither does this one while it is not
  const active = rule.status === 'active';
  const others = active
    ? (await db.rules.listRules(rule.workspace_id)).filter(
        other =>
          other.status === 'active' &&
          other.id !== rule.id &&
          other.entity_type_id === rule.entity_type_id
      )
    : [];
  const known = await familiesAskedFor(db, rule.workspace_id, [rule, ...others]);
  const own = actions.map(action => unitsOfAction(rule, action, attributes, known));
  // What the actions themselves read: a condition is read by all of them, so moving one is no help
  const unconditional = {
    ...rule,
    definition: { ...rule.definition, record_filter: { match: 'all' as const, conditions: [] } }
  };
  const written = own.map(keysOf);
  const read = actions.map(
    action =>
      new Set(
        unitsOfAction(unconditional, action, attributes, known).flatMap(unit =>
          unit.inputs.map(addressKey)
        )
      )
  );
  const plugin = active ? listRules().flatMap(item => unitsOfPluginRule(item, attributes)) : [];
  const theirs = others.map(other => ({
    code: other.code,
    exclusive: mutuallyExclusive(record_filter, other.definition.record_filter, attributes),
    units: unitsOfRule(other, attributes, known)
  }));
  const inCycles = active
    ? unitsInCycles([...plugin, ...theirs.flatMap(({ units }) => units), ...own.flat()])
    : new Set<RuleUnit>();

  const codeOf = (index: number) =>
    attributes.find(({ id }) => id === actions[index]!.attribute_id)?.code ?? '';

  /** Why the action clashes with others of the rule */
  const within = (index: number): string | null => {
    const first = actions.findIndex(
      ({ attribute_id }) => attribute_id === actions[index]!.attribute_id
    );
    if (first < index) return `Action ${first + 1} already writes '${codeOf(index)}'`;
    const later = written.findIndex(
      (targets, other) => other > index && !targets.isDisjointFrom(read[index]!)
    );
    return later === -1
      ? null
      : `It reads '${codeOf(later)}', which action ${later + 1} writes; move it below that action`;
  };

  /** Why the action clashes with other rules, or reads what it writes */
  const outside = (index: number): string | null => {
    const writes = (unit: RuleUnit) => written[index]!.has(addressKey(unit.target));
    const other = theirs.find(({ exclusive, units }) => !exclusive && units.some(writes));
    if (other) {
      return `Rule '${other.code}' already writes the same attribute for some of these records`;
    }
    const taken = plugin.find(writes);
    if (taken) return `Rule '${taken.code}' of a plugin already writes the same attribute`;
    if (
      active &&
      own[index]!.some(unit => unit.inputs.some(i => addressKey(i) === addressKey(unit.target)))
    ) {
      return 'The rule reads what it writes';
    }
    return own[index]!.some(unit => inCycles.has(unit))
      ? 'The rule would form a cycle with other rules'
      : null;
  };
  return { within, outside };
};

/** Why a rule cannot be applied as it is: all of it, or some of its actions. */
export type RuleProblems = {
  rule: string | null;
  /** One for each action, in order; null for those that can be applied */
  actions: (string | null)[];
};

/** Why nothing of the rule can be applied, or null when at least one action can. */
export const wholeProblem = ({ rule, actions }: RuleProblems): string | null =>
  rule ?? (actions.every(problem => problem !== null) ? (actions[0] ?? null) : null);

/** The actions that cannot be applied, by their place. */
export const actionProblems = ({ actions }: RuleProblems) =>
  actions.flatMap((message, action) => (message === null ? [] : [{ action, message }]));

/** Why the rule cannot be applied as it is, with the reason for each action on its own. */
export const ruleProblems = async (db: DatabaseAdapter, rule: RuleDb): Promise<RuleProblems> => {
  const { workspace_id: workspace, definition } = rule;
  const { actions } = definition;
  const whole = (problem: string): RuleProblems => ({
    rule: problem,
    actions: actions.map(() => null)
  });
  const family = await familyProblem(db, rule);
  if (family !== null) return whole(family);
  const attributes = await db.attributes.listAttributes(workspace, true);
  const scopes = {
    locales: new Set((await db.locales.listLocales(workspace)).map(locale => locale.code)),
    channels: new Set((await db.locales.listChannels(workspace)).map(channel => channel.code)),
    catalogs: new Set((await db.catalogs.listCatalogs(workspace)).map(catalog => catalog.code))
  };
  const refused =
    (definition.check
      ? checkScopeProblem(definition, attributes, scopes)
      : ruleScopeProblem(definition, attributes, scopes)) ??
    (await conditionProblem(db, rule, attributes));
  if (refused !== null) return whole(refused);
  // It writes nothing, so it clashes with nothing
  if (definition.check) return { rule: null, actions: [] };

  if (definition.catalogs) {
    const following = await catalogFollowingDefaults(db, rule);
    if (following !== null) {
      return whole(
        `The conditions of the catalog '${following}' look at a value this rule sets, so records would keep entering and leaving it`
      );
    }
  }

  const clashes = await loadClashes(db, rule, attributes);
  const problemOf = async (action: RuleAction, index: number): Promise<string | null> => {
    const attribute = attributes.find(candidate => candidate.id === action.attribute_id);
    if (!attribute || attribute.archived) return 'The attribute to write is gone or archived';
    if (definition.catalogs && !attribute.scopable) {
      return `Attribute '${attribute.code}' does not vary by catalog`;
    }
    const policy = await policyOf(db, workspace, attribute);
    if (!mayWrite(policy.sources, ruleSource(rule.code))) {
      return `The source precedence of '${attribute.code}' does not let this rule write it`;
    }
    return (
      conditionScopeProblem(definition, attribute, attributes) ??
      (await actionProblem(
        db,
        workspace,
        action,
        attribute,
        attributes,
        scopes,
        definition.locales
      )) ??
      clashes.within(index) ??
      clashes.outside(index)
    );
  };
  return { rule: null, actions: await Promise.all(actions.map(problemOf)) };
};
