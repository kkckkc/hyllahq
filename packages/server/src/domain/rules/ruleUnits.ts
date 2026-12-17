import { parseTemplate, renderTemplate } from '@hyllahq/api-types/channelTemplate';
import { unscoped } from '@hyllahq/api-types/valuesContract';
import type { Installed } from '../../plugins/extensions';
import type { PluginRule } from '../../plugins/rules';
import type { AttributeDb } from '../attributes/db/attributesDatabase';
import { plainText } from '../channels/channelTransform';
import type { RuleDb } from './db/rulesDatabase';

/** Where a value is, with `''` for one without a locale or channel. */
export type Address = { attributeId: string; locale: string; channel: string };

export const addressKey = ({ attributeId, locale, channel }: Address) =>
  `${attributeId}|${locale}|${channel}`;

/**
 * One rule writing one address. Rules an administrator defined and rules of plugins are both
 * run as these.
 */
export type RuleUnit = {
  /** The rule writes as `rule:<code>` */
  code: string;
  applies: (entity: { entity_type_id: string; family_id: string }) => boolean;
  target: Address;
  inputs: Address[];
  /** Writes only where no other source has a value */
  fillEmpty: boolean;
  /** The value of the target, or undefined for none. `read` gives what is shown at an input. */
  compute: (read: (address: Address) => unknown) => unknown;
};

export const ruleSource = (code: string) => `rule:${code}`;

const stored = (scope: string) => (scope === unscoped ? '' : scope);

const escapeHtml = (text: string) =>
  text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

/**
 * The units of a rule, one for each locale and channel of its target. None when it refers to an
 * attribute that is gone or archived.
 */
export const unitsOfRule = (
  rule: Pick<RuleDb, 'code' | 'entity_type_id' | 'definition'>,
  attributes: readonly AttributeDb[]
): RuleUnit[] => {
  const { family_ids, target, action } = rule.definition;
  const usable = attributes.filter(attribute => !attribute.archived);
  const targetAttribute = usable.find(attribute => attribute.id === target.attribute_id);
  if (!targetAttribute) return [];

  const applies: RuleUnit['applies'] = entity =>
    entity.entity_type_id === rule.entity_type_id &&
    (family_ids.length === 0 || family_ids.includes(entity.family_id));

  const unit = (
    address: Address,
    inputs: Address[],
    fillEmpty: boolean,
    compute: RuleUnit['compute']
  ): RuleUnit => ({ code: rule.code, applies, target: address, inputs, fillEmpty, compute });

  return target.locales.flatMap(locale =>
    target.channels.flatMap(channel => {
      const address = {
        attributeId: targetAttribute.id,
        locale: stored(locale),
        channel: stored(channel)
      };
      if (action.kind === 'default') {
        return [unit(address, [], true, () => action.value)];
      }
      const fillEmpty = action.mode === 'fill_empty';
      if (action.kind === 'copy') {
        if (!usable.some(attribute => attribute.id === action.from.attribute_id)) return [];
        const from = {
          attributeId: action.from.attribute_id,
          locale: stored(action.from.locale),
          channel: stored(action.from.channel)
        };
        return [unit(address, [from], fillEmpty, read => read(from))];
      }

      const nodes = parseTemplate(action.template);
      const inputs = new Map<string, { attribute: AttributeDb; address: Address }>();
      for (const node of nodes.flatMap(n => (n.kind === 'optional' ? n.parts : [n]))) {
        if (node.kind !== 'value') continue;
        const attribute = usable.find(candidate => candidate.code === node.code);
        if (!attribute) return [];
        inputs.set(node.code, {
          attribute,
          address: {
            attributeId: attribute.id,
            locale: attribute.localizable ? address.locale : '',
            channel: attribute.scopable ? address.channel : ''
          }
        });
      }
      const required = nodes.flatMap(node => (node.kind === 'value' ? [node.code] : []));
      return [
        unit(
          address,
          [...inputs.values()].map(input => input.address),
          fillEmpty,
          read => {
            const textOf = (code: string) => {
              const input = inputs.get(code)!;
              const value = read(input.address);
              return value === undefined ? '' : plainText(value, input.attribute);
            };
            if (required.some(code => textOf(code) === '')) return undefined;
            const text = renderTemplate(nodes, textOf);
            if (text === '') return undefined;
            return targetAttribute.type === 'rich_text' ? `<p>${escapeHtml(text)}</p>` : text;
          }
        )
      ];
    })
  );
};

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
      ? [{ code: input, address: { attributeId: attribute.id, locale: '', channel: '' } }]
      : [];
  });
  return [
    {
      code,
      applies: () => true,
      target: { attributeId: target.id, locale: '', channel: '' },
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
