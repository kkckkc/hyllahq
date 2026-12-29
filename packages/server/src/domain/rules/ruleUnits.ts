import { currencyDigits } from '@hyllahq/api-types/attributeTypes/price';
import {
  missesRequired,
  parseTemplate,
  placeholdersOf,
  renderTemplate
} from '@hyllahq/api-types/channelTemplate';
import {
  convertMeasurement,
  isUnitInFamily,
  type MeasurementFamily
} from '@hyllahq/api-types/measurementUnits';
import {
  evaluateFormula,
  FormulaEvaluationError,
  type FormulaInput,
  formulaInputs,
  parseFormula,
  roundTo
} from '@hyllahq/api-types/ruleFormula';
import type { AttributeCondition, FamilyCondition } from '@hyllahq/api-types/recordFilter';
import { lookedUp, pairKey } from '@hyllahq/api-types/ruleMap';
import type { RuleAction } from '@hyllahq/api-types/rulesContract';
import { limitText } from '@hyllahq/api-types/templateLimit';
import { unscoped } from '@hyllahq/api-types/valuesContract';
import type { Installed } from '../../plugins/extensions';
import type { PluginRule } from '../../plugins/rules';
import type { AttributeDb } from '../attributes/db/attributesDatabase';
import { plainTemplateValues } from '../channels/channelTransform';
import type { RuleDb } from './db/rulesDatabase';
import { conditionHolds, familyHolds, filterHolds } from './ruleConditions';

/** Where a value is, with `''` for one without a locale, channel or catalog. */
export type Address = { attributeId: string; locale: string; channel: string; catalog: string };

export const addressKey = ({ attributeId, locale, channel, catalog }: Address) =>
  `${attributeId}|${locale}|${channel}|${catalog}`;

/**
 * One rule writing one address. Rules an administrator defined and rules of plugins are both
 * run as these.
 */
export type RuleUnit = {
  /** The rule writes as `rule:<code>` */
  code: string;
  applies: (entity: { entity_type_id: string }) => boolean;
  /** With a catalog, the rule is only for the records in it */
  target: Address;
  /** What the value and the conditions depend on; a change to one runs the rule */
  inputs: Address[];
  /** Whether the record meets the filter of the rule; left out for a rule without conditions */
  matches?: (read: (address: Address) => unknown, entity: { family_id: string }) => boolean;
  /** The conditions that keep the record from meeting the filter, by place from 0; none if it does */
  unmet?: (read: (address: Address) => unknown, entity: { family_id: string }) => number[];
  /**
   * Set for rules an administrator defines. Two may write one address when their conditions cannot
   * both hold, so what one wrote never stands in the way of the other.
   */
  exclusive?: true;
  /** Writes only where no other source has a value */
  fillEmpty: boolean;
  /** With `fillEmpty`: leaves what it wrote as it is, whatever changes on the record */
  once?: boolean;
  /** Sets aside the values of other sources that would be shown instead of its own */
  overwrites?: boolean;
  /** Set for a rule whose values are proposed: it writes only when it is rehearsed or tried */
  proposes?: boolean;
  /** Set for a nightly or manual rule: it runs only when it is told to, or tried */
  scheduled?: boolean;
  /** The value of the target, or undefined for none. `read` gives what is shown at an input. */
  compute: (read: (address: Address) => unknown) => unknown | Promise<unknown>;
  /** What the rule looks up and has no pair for. It can still write what it found for the rest. */
  unpaired?: (read: (address: Address) => unknown) => unknown[];
};

export const ruleSource = (code: string) => `rule:${code}`;

/** Why a rule has no value for one record, such as a missing input; reported, not only logged. */
export class RuleProblem extends Error {
  constructor(
    readonly code: string,
    message: string
  ) {
    super(message);
  }
}

/**
 * A rule that gave no answer this time, such as a sandboxed one that failed: the record keeps
 * what the rule wrote before, and the reason is reported.
 */
export class RuleSkip extends RuleProblem {}

/**
 * The number a formula reads from a value of a number, measurement or price attribute. Without a
 * unit, a measurement is read in `unit` when it is of the same family, else in its default unit.
 */
export const formulaNumber = (
  value: unknown,
  attribute: Pick<AttributeDb, 'type' | 'config'>,
  qualifier: string | undefined,
  unit?: string
): number | undefined => {
  if (value === undefined || value === null) return undefined;
  if (attribute.type === 'number') return typeof value === 'number' ? value : undefined;
  if (attribute.type === 'measurement') {
    const { amount, unit: from } = value as { amount: number; unit: string };
    const { family, default_unit } = attribute.config as {
      family: MeasurementFamily;
      default_unit: string;
    };
    const to =
      qualifier ?? (unit !== undefined && isUnitInFamily(family, unit) ? unit : default_unit);
    if (!isUnitInFamily(family, from) || !isUnitInFamily(family, to)) return undefined;
    return convertMeasurement(family, amount, from, to);
  }
  if (attribute.type === 'price' && Array.isArray(value)) {
    const price = (value as { amount: string; currency: string }[]).find(
      item => item.currency === qualifier
    );
    return price === undefined ? undefined : Number(price.amount);
  }
  return undefined;
};

const parsedTemplate = (text: string) => {
  try {
    return parseTemplate(text);
  } catch {
    return null;
  }
};

const parsedFormula = (text: string) => {
  try {
    return parseFormula(text);
  } catch {
    return null;
  }
};

/**
 * The value of a number, measurement or price attribute for the result of a formula. A price holds
 * the currency of the rule only.
 */
const calculatedValue = (result: number, attribute: AttributeDb, currency: string | undefined) => {
  if (attribute.type === 'price') {
    // Refused when the rule is saved, so this is a rule stored in another way
    if (currency === undefined) throw new RuleProblem('refused', 'The rule names no currency');
    const digits = currencyDigits(currency);
    return [{ amount: roundTo(result, digits).toFixed(digits), currency }];
  }
  const { decimals } = attribute.config as { decimals?: number };
  if (attribute.type === 'measurement') {
    const { default_unit } = attribute.config as { default_unit: string };
    return {
      amount: decimals === undefined ? result : roundTo(result, decimals),
      unit: default_unit
    };
  }
  return roundTo(result, decimals ?? 0);
};

/** How the table of an action turns what it reads into what it writes. */
const lookupOf = ({ pairs, otherwise }: Extract<RuleAction, { kind: 'map' }>) => {
  const table = new Map(pairs.map(({ from, to }) => [pairKey(from), to]));
  const isPaired = (item: unknown) => table.has(pairKey(item));
  return {
    valueOf: (value: unknown) => {
      const found = lookedUp(value).flatMap(item => {
        const to = isPaired(item) ? table.get(pairKey(item)) : otherwise;
        return to === undefined ? [] : [to];
      });
      // Each option has a list of options, of which there may be some in common
      return Array.isArray(value) && found.length > 0 ? [...new Set(found.flat())] : found[0];
    },
    unpairedOf: (value: unknown) =>
      otherwise === undefined ? lookedUp(value).filter(item => !isPaired(item)) : []
  };
};

/** A condition, with the attribute it is about. */
type Test =
  FamilyCondition | { field: 'attribute'; condition: AttributeCondition; attribute: AttributeDb };

const stored = (scope: string) => (scope === unscoped ? '' : scope);

const escapeHtml = (text: string) =>
  text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

/**
 * The units of one action of a rule, one for each locale and channel, or catalog, of the rule that its attribute
 * varies by. None when it refers to an attribute that is gone or archived, or the conditions of the
 * rule do or to a family that is not among `families`: without a condition it would write more.
 */
export const unitsOfAction = (
  rule: Pick<RuleDb, 'code' | 'entity_type_id' | 'definition'>,
  action: RuleAction,
  attributes: readonly AttributeDb[],
  families: ReadonlySet<string>
): RuleUnit[] => {
  const { record_filter, locales, channels, catalogs = [], mode, output, runs } = rule.definition;
  const usable = attributes.filter(attribute => !attribute.archived);
  const targetAttribute = usable.find(attribute => attribute.id === action.attribute_id);
  if (!targetAttribute) return [];
  // Written once, it would be shared with what is outside the catalogs
  if (catalogs.length > 0 && !targetAttribute.scopable) return [];
  const { match, conditions } = record_filter;
  const tests = conditions.flatMap((condition): Test[] => {
    if (condition.field === 'family') {
      return condition.values.every(id => families.has(id)) ? [condition] : [];
    }
    const attribute = usable.find(candidate => candidate.id === condition.attribute_id);
    return attribute ? [{ field: 'attribute', condition, attribute }] : [];
  });
  if (tests.length < conditions.length) return [];

  const applies: RuleUnit['applies'] = entity => entity.entity_type_id === rule.entity_type_id;

  /** Where an input is read for an address of the target */
  const inputAt = (address: Address, attribute: AttributeDb): Address => ({
    attributeId: attribute.id,
    locale: attribute.localizable ? address.locale : '',
    channel: attribute.scopable ? address.channel : '',
    catalog: attribute.scopable ? address.catalog : ''
  });

  /** Where the one attribute of a copy or a table is read for an address, if it is still there */
  const sourceAt = (
    address: Address,
    { attribute_id, locale, channel }: Extract<RuleAction, { from: unknown }>['from']
  ): Address | null => {
    const source = usable.find(attribute => attribute.id === attribute_id);
    if (!source) return null;
    return {
      ...inputAt(address, source),
      ...(locale !== undefined && { locale: stored(locale) }),
      ...(channel !== undefined && { channel: stored(channel) })
    };
  };

  const lookup = action.kind === 'map' ? lookupOf(action) : null;

  const unit = (
    address: Address,
    inputs: Address[],
    writes: Pick<RuleUnit, 'fillEmpty' | 'once' | 'overwrites'>,
    compute: RuleUnit['compute']
  ): RuleUnit => {
    const placed = tests.map(test =>
      test.field === 'family' ? test : { ...test, address: inputAt(address, test.attribute) }
    );
    const all = [
      ...inputs,
      ...placed.flatMap(test => (test.field === 'family' ? [] : test.address))
    ];
    const holds = (
      test: (typeof placed)[number],
      read: (address: Address) => unknown,
      entity: { family_id: string }
    ) =>
      test.field === 'family'
        ? familyHolds(test, entity.family_id)
        : conditionHolds(test.condition, test.attribute, read(test.address));
    const matches: RuleUnit['matches'] = (read, entity) =>
      filterHolds(match, placed, test => holds(test, read, entity));
    return {
      code: rule.code,
      applies,
      target: address,
      inputs: [...new Map(all.map(input => [addressKey(input), input])).values()],
      ...(placed.length > 0 && {
        matches,
        unmet: (read, entity) =>
          matches(read, entity)
            ? []
            : placed.flatMap((test, index) => (holds(test, read, entity) ? [] : [index]))
      }),
      exclusive: true,
      ...(output === 'propose' && { proposes: true }),
      ...(runs !== 'on_change' && { scheduled: true }),
      ...writes,
      compute
    };
  };

  const scopes =
    catalogs.length > 0
      ? catalogs.map(catalog => ({ channel: '', catalog }))
      : (targetAttribute.scopable ? channels : [unscoped]).map(channel => ({
          channel: stored(channel),
          catalog: ''
        }));

  // An attribute that varies by neither is written once, whatever the rule runs for
  return (targetAttribute.localizable ? locales : [unscoped]).flatMap(locale =>
    scopes.flatMap(scope => {
      const address = {
        attributeId: targetAttribute.id,
        locale: stored(locale),
        ...scope
      };
      if (action.kind === 'default') {
        // Without a value for the locale, nothing is written there
        const value = action.values ? action.values[locale] : action.value;
        if (value === undefined) return [];
        return [unit(address, [], { fillEmpty: true }, () => value)];
      }
      const writes = {
        fillEmpty: mode === 'fill_empty' || mode === 'fill_once',
        once: mode === 'fill_once',
        overwrites: mode === 'overwrite'
      };
      if (action.kind === 'copy') {
        const from = sourceAt(address, action.from);
        return from ? [unit(address, [from], writes, read => read(from))] : [];
      }
      if (action.kind === 'map') {
        const from = sourceAt(address, action.from);
        if (!from) return [];
        return [
          {
            ...unit(address, [from], writes, read => lookup!.valueOf(read(from))),
            unpaired: read => lookup!.unpairedOf(read(from))
          }
        ];
      }

      const inputAddress = (attribute: AttributeDb) => inputAt(address, attribute);

      if (action.kind === 'calculate') {
        const formula = parsedFormula(action.formula);
        if (!formula) return [];
        const inputs = new Map<string, { attribute: AttributeDb; address: Address }>();
        for (const { code } of formulaInputs(formula)) {
          const attribute = usable.find(candidate => candidate.code === code);
          if (!attribute) return [];
          inputs.set(code, { attribute, address: inputAddress(attribute) });
        }
        const targetUnit =
          targetAttribute.type === 'measurement'
            ? (targetAttribute.config as { default_unit: string }).default_unit
            : undefined;
        const addresses = new Map(
          [...inputs.values()].map(input => [addressKey(input.address), input.address])
        );
        return [
          unit(address, [...addresses.values()], writes, read => {
            const numberOf = ({ code, qualifier }: FormulaInput) => {
              const input = inputs.get(code)!;
              return formulaNumber(read(input.address), input.attribute, qualifier, targetUnit);
            };
            try {
              return calculatedValue(
                evaluateFormula(formula, numberOf),
                targetAttribute,
                action.currency
              );
            } catch (error) {
              if (!(error instanceof FormulaEvaluationError)) throw error;
              throw new RuleProblem(error.code, error.message);
            }
          })
        ];
      }

      const nodes = parsedTemplate(action.template);
      if (!nodes) return [];
      const inputs = new Map<string, { attribute: AttributeDb; address: Address }>();
      for (const code of placeholdersOf(nodes)) {
        const attribute = usable.find(candidate => candidate.code === code);
        if (!attribute) return [];
        inputs.set(code, { attribute, address: inputAddress(attribute) });
      }
      return [
        unit(
          address,
          [...inputs.values()].map(input => input.address),
          writes,
          read => {
            const values = plainTemplateValues(code => {
              const { attribute, address } = inputs.get(code)!;
              const value = read(address);
              return value === undefined ? undefined : { value, attribute };
            });
            if (missesRequired(nodes, values)) return undefined;
            const text = limitText(renderTemplate(nodes, values), action.limit);
            if (text === '') return undefined;
            return targetAttribute.type === 'rich_text' ? `<p>${escapeHtml(text)}</p>` : text;
          }
        )
      ];
    })
  );
};

/** The units of all actions of a rule. An action that cannot be applied leaves the others as they are. */
export const unitsOfRule = (
  rule: Pick<RuleDb, 'code' | 'entity_type_id' | 'definition'>,
  attributes: readonly AttributeDb[],
  families: ReadonlySet<string>
): RuleUnit[] =>
  rule.definition.actions.flatMap(action => unitsOfAction(rule, action, attributes, families));

/** The unit of a plugin's rule, which reads and writes without a locale or channel. */
export const unitsOfPluginRule = (
  { code, item, config }: Installed<PluginRule>,
  attributes: readonly AttributeDb[]
): RuleUnit[] => {
  const byCode = new Map(attributes.map(attribute => [attribute.code, attribute]));
  const target = byCode.get(item.target);
  if (!target || target.archived || target.localizable || target.scopable) return [];
  const inputs = item.inputs.flatMap(input => {
    const attribute = byCode.get(input);
    return attribute
      ? [
          {
            code: input,
            address: { attributeId: attribute.id, locale: '', channel: '', catalog: '' }
          }
        ]
      : [];
  });
  return [
    {
      code,
      applies: () => true,
      target: { attributeId: target.id, locale: '', channel: '', catalog: '' },
      inputs: inputs.map(input => input.address),
      fillEmpty: false,
      compute: read =>
        item.derive(
          Object.fromEntries(
            inputs.flatMap(input => {
              const value = read(input.address);
              return value === undefined ? [] : [[input.code, value]];
            })
          ),
          config
        )
    }
  ];
};

/**
 * The units with each after those whose targets it reads, so that rules build on each other in
 * one pass. `cyclic` are those that cannot be placed; they are last, in the order given.
 */
export const orderUnits = <U extends Pick<RuleUnit, 'target' | 'inputs'>>(
  units: readonly U[]
): { ordered: U[]; cyclic: U[] } => {
  const waiting = new Map<string, number>();
  for (const { target } of units) {
    waiting.set(addressKey(target), (waiting.get(addressKey(target)) ?? 0) + 1);
  }
  const ordered: U[] = [];
  let left = [...units];
  while (left.length > 0) {
    const ready = left.find(unit => unit.inputs.every(input => !waiting.get(addressKey(input))));
    if (!ready) break;
    ordered.push(ready);
    left = left.filter(unit => unit !== ready);
    const key = addressKey(ready.target);
    waiting.set(key, waiting.get(key)! - 1);
  }
  return { ordered: [...ordered, ...left], cyclic: left };
};

/** The units that are part of a cycle: what they write leads back to what they read. */
export const unitsInCycles = <U extends Pick<RuleUnit, 'target' | 'inputs'>>(
  units: readonly U[]
): Set<U> => {
  // Those that only follow a cycle cannot be placed either
  const { cyclic } = orderUnits(units);
  const readers = new Map<string, U[]>();
  for (const unit of cyclic) {
    for (const input of unit.inputs) {
      const key = addressKey(input);
      readers.set(key, [...(readers.get(key) ?? []), unit]);
    }
  }
  const leadsBack = (start: U) => {
    const seen = new Set<U>();
    const left = [start];
    for (let unit = left.pop(); unit; unit = left.pop()) {
      for (const reader of readers.get(addressKey(unit.target)) ?? []) {
        if (reader === start) return true;
        if (seen.has(reader)) continue;
        seen.add(reader);
        left.push(reader);
      }
    }
    return false;
  };
  return new Set(cyclic.filter(leadsBack));
};
