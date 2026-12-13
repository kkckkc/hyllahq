import type { Attribute } from '@hyllahq/api-types/attributesContract';
import { requireAttributeType } from '@hyllahq/api-types/attributeTypes/registry';
import { fail } from '@hyllahq/api-types/attributeTypes/definition';

/** The part of an attribute that decides what a valid value looks like. */
export type AttributeDefinition = Attribute extends infer A
  ? A extends { type: infer T; config: infer C }
    ? { type: T; config: C }
    : never
  : never;

export type ParsedValue = {
  /** The value in the form that is stored */
  value: unknown;
  /** The number to filter and sort on: the number itself, or a measurement in its base unit */
  number: number | null;
};

type ParseOptions = {
  /** The value being replaced, so that a retired option that is already set stays valid. */
  previous?: unknown;
  /** When given, broken rules are collected here instead of refusing the value. */
  warnings?: string[];
  /** Today as YYYY-MM-DD, for date rules */
  today?: string;
};

/**
 * Checks a raw value against an attribute and returns it in canonical form. Throws
 * `AttributeValueError` with a message fit for users when the value is not valid.
 */
export const parseAttributeValue = (
  attribute: AttributeDefinition,
  raw: unknown,
  { previous, warnings, today }: ParseOptions = {}
): ParsedValue => {
  const type = requireAttributeType(attribute.type);
  const valid = type.validate(raw, attribute.config, {
    previous,
    today,
    rule: message => {
      if (message === null) return;
      if (warnings) warnings.push(message);
      else fail(message);
    }
  });
  const value = type.normalise(valid, attribute.config);
  return { value, number: type.number?.(value, attribute.config) ?? null };
};
