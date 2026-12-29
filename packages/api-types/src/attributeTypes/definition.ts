import type { z } from 'zod';

/** A value that breaks the rules of its attribute; the message is fit for users. */
export class AttributeValueError extends Error {}

/** A CSV cell that cannot be read as a value of its attribute. */
export class CellError extends Error {}

export const fail = (message: string): never => {
  throw new AttributeValueError(message);
};

export type ValidateContext = {
  /** The value being replaced, so that a retired option that is already set stays valid. */
  previous?: unknown;
  /** Today as YYYY-MM-DD, for date rules */
  today?: string | undefined;
  /**
   * Reports a broken rule that the settings may downgrade to a warning; null is a rule that holds.
   * Use `fail` instead for values that are not of the type at all.
   */
  rule: (message: string | null) => void;
};

/**
 * A test of a value: `any_of` and `none_of` look at the keys of `searchEntries`, `range` at the key
 * or `number`, `equals` and `not_equals` at the whole value, `contains` and `not_contains` at the
 * text of `searchEntries`, and `at_least` and `at_most` at how many of those there are.
 */
export type FilterTest =
  | 'any_of'
  | 'none_of'
  | 'equals'
  | 'not_equals'
  | 'range'
  | 'contains'
  | 'not_contains'
  | 'at_least'
  | 'at_most';

/** What filters, facets and free-text search find a value by. */
export type SearchEntry = { key: string | null; text: string | null };

/** The settings of a channel that shape what it is sent. */
export type ExportChannel = { currency_codes: readonly string[] };

/**
 * One attribute type. Core and plugin types are both described by this; see
 * `docs/attribute-types.md`. It is used by the server and the web app, so it must run in both.
 * The members are methods so that definitions of different configs fit in one registry.
 */
export type AttributeTypeDefinition<Config = unknown, Valid = unknown> = {
  /** `text` for a core type; a plugin's type is registered as `<plugin>.<code>` */
  code: string;
  label: string;
  /** A few words on what the type holds, shown when choosing a type */
  hint: string;
  /** The settings of an attribute of the type */
  configSchema: z.ZodType<Config>;
  /** Why the settings cannot change like this without reinterpreting stored values */
  configChangeProblem?(current: Config, next: Config): string | undefined;
  /** Checks a raw value, throwing `AttributeValueError` when it is not one */
  validate(raw: unknown, config: Config, context: ValidateContext): Valid;
  /** The canonical JSON form, which is what is stored and returned by the API */
  normalise(value: Valid, config: Config): unknown;
  /** The number to filter and sort on, derived from the canonical value */
  number?(value: unknown, config: Config): number | null;
  /** How the value is found; strings, booleans, lists of strings and numbers by default */
  searchEntries?(value: unknown, number: number | null): SearchEntry[];
  /** The CSV cell of a value, as `fromCell` reads it back */
  toCell(value: unknown, config: Config): string;
  /** The raw value of a non-empty CSV cell, to be checked with `validate` */
  fromCell(cell: string, config: Config): unknown;
  /** Short text for lists of records, or null when the type has none */
  display(value: unknown, config: Config): string | null;
  /**
   * The value as running text in the language of its locale, which quality criteria spell-check and
   * measure; null when it is not prose, such as a code or a web address.
   */
  prose?(value: unknown, config: Config): string | null;
  /** The value as a channel is sent it */
  forChannel?(value: unknown, channel: ExportChannel): unknown;
  /**
   * How values can be tested in a filter, besides being empty or not, which every type can. `any_of`
   * also makes a facet of counted values, and `range` one with bounds.
   */
  filterTests?: readonly FilterTest[];
};

export const defineAttributeType = <Config, Valid>(
  definition: AttributeTypeDefinition<Config, Valid>
) => definition;
