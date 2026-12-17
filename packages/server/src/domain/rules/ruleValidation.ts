import { mayWrite } from '@hyllahq/api-types/attributeOwnership';
import { AttributeValueError } from '@hyllahq/api-types/attributeTypes/definition';
import { NON_TEMPLATE_TYPES } from '@hyllahq/api-types/channelMappings';
import { parseTemplate, placeholdersOf, TemplateError } from '@hyllahq/api-types/channelTemplate';
import { unscoped } from '@hyllahq/api-types/valuesContract';
import type { DatabaseAdapter } from '../../db/database';
import { listRules } from '../../plugins/extensions';
import { policyOf } from '../attributes/attributePolicy';
import type { AttributeDb } from '../attributes/db/attributesDatabase';
import { parseForAttribute, ValueError } from '../values/valueService';
import type { RuleDb } from './db/rulesDatabase';
import { addressKey, orderUnits, ruleSource, unitsOfPluginRule, unitsOfRule } from './ruleUnits';

const TEMPLATE_TARGETS = ['text', 'rich_text'];

type Scopes = { locales: Set<string>; channels: Set<string> };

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

const actionProblem = async (
  db: DatabaseAdapter,
  rule: RuleDb,
  target: AttributeDb,
  attributes: readonly AttributeDb[],
  scopes: Scopes
): Promise<string | null> => {
  const { action } = rule.definition;
  if (action.kind === 'default') {
    try {
      await parseForAttribute(db, rule.workspace_id, target, action.value);
      return null;
    } catch (error) {
      if (!(error instanceof ValueError || error instanceof AttributeValueError)) throw error;
      return `The default value is not accepted: ${error.message}`;
    }
  }

  if (action.kind === 'copy') {
    const from = attributes.find(attribute => attribute.id === action.from.attribute_id);
    if (!from || from.archived) return 'The attribute to copy from is gone or archived';
    if (from.type !== target.type) {
      return `Attributes '${from.code}' and '${target.code}' are of different types`;
    }
    return (
      scopeProblem([action.from.locale], from.localizable, scopes.locales, 'locale', from) ??
      scopeProblem([action.from.channel], from.scopable, scopes.channels, 'channel', from)
    );
  }

  if (!TEMPLATE_TARGETS.includes(target.type)) return 'A template can only write text';
  let codes: string[];
  try {
    codes = placeholdersOf(parseTemplate(action.template));
  } catch (error) {
    if (!(error instanceof TemplateError)) throw error;
    return error.message;
  }
  for (const code of codes) {
    const input = attributes.find(attribute => attribute.code === code && !attribute.archived);
    if (!input) return `Attribute '${code}' not found`;
    if (NON_TEMPLATE_TYPES.includes(input.type)) {
      return `Attribute '${code}' cannot be used in a template`;
    }
    if ((input.localizable && !target.localizable) || (input.scopable && !target.scopable)) {
      return `Attribute '${code}' varies by locale or channel, and '${target.code}' does not`;
    }
  }
  return null;
};

const overlaps = (a: readonly string[], b: readonly string[]) => a.some(item => b.includes(item));

/** Why the rule clashes with the other enabled rules: two writing one address, or a cycle. */
const clash = async (
  db: DatabaseAdapter,
  rule: RuleDb,
  attributes: readonly AttributeDb[]
): Promise<string | null> => {
  const others = (await db.rules.listRules(rule.workspace_id)).filter(
    other => other.enabled && other.id !== rule.id && other.entity_type_id === rule.entity_type_id
  );
  const own = unitsOfRule(rule, attributes);
  const targets = new Set(own.map(unit => addressKey(unit.target)));
  const families = rule.definition.family_ids;
  for (const other of others) {
    const theirs = other.definition.family_ids;
    if (families.length > 0 && theirs.length > 0 && !overlaps(families, theirs)) continue;
    if (unitsOfRule(other, attributes).some(unit => targets.has(addressKey(unit.target)))) {
      return `Rule '${other.code}' already writes the same attribute for some of these records`;
    }
  }
  const plugin = listRules().flatMap(item => unitsOfPluginRule(item, attributes));
  const taken = plugin.find(unit => targets.has(addressKey(unit.target)));
  if (taken) return `Rule '${taken.code}' of a plugin already writes the same attribute`;

  if (own.some(unit => unit.inputs.some(i => addressKey(i) === addressKey(unit.target)))) {
    return 'The rule reads what it writes';
  }
  const all = [...plugin, ...others.flatMap(other => unitsOfRule(other, attributes)), ...own];
  return orderUnits(all).cyclic.length > 0 ? 'The rule would form a cycle with other rules' : null;
};

/** Why the rule cannot be applied as it is, or null when it can. */
export const ruleProblem = async (db: DatabaseAdapter, rule: RuleDb): Promise<string | null> => {
  const { workspace_id: workspace } = rule;
  const { family_ids, target } = rule.definition;
  for (const id of family_ids) {
    const family = await db.entities.getFamily(workspace, id);
    if (family?.entity_type_id !== rule.entity_type_id) {
      return 'A family of the rule does not belong to the entity type';
    }
  }
  const attributes = await db.attributes.listAttributes(workspace, true);
  const attribute = attributes.find(candidate => candidate.id === target.attribute_id);
  if (!attribute || attribute.archived) return 'The attribute to write is gone or archived';

  const scopes = {
    locales: new Set((await db.locales.listLocales(workspace)).map(locale => locale.code)),
    channels: new Set((await db.locales.listChannels(workspace)).map(channel => channel.code))
  };
  const problem =
    scopeProblem(target.locales, attribute.localizable, scopes.locales, 'locale', attribute) ??
    scopeProblem(target.channels, attribute.scopable, scopes.channels, 'channel', attribute);
  if (problem !== null) return problem;

  const policy = await policyOf(db, workspace, attribute);
  if (!mayWrite(policy.sources, ruleSource(rule.code))) {
    return `The source precedence of '${attribute.code}' does not let this rule write it`;
  }
  return (
    (await actionProblem(db, rule, attribute, attributes, scopes)) ??
    (rule.enabled ? await clash(db, rule, attributes) : null)
  );
};
