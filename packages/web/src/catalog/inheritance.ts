import { UI_SOURCE } from '@hyllahq/api-types/attributeOwnership';
import type { Attribute } from '@hyllahq/api-types/attributesContract';
import type { EntityTreeItem } from '@hyllahq/api-types/entitiesContract';
import type { VariantDefinition } from '@hyllahq/api-types/variantDefinitionsContract';
import { type ResolvedValue, unscoped } from '@hyllahq/api-types/valuesContract';
import { type ContentScope, scopeId } from './contentScope';
import { ownerLevel } from './variantTree';

/** The part of a resolved value that inheritance looks at. */
export type LevelValue = Pick<ResolvedValue, 'attribute_id' | 'value' | 'from' | 'review'>;

/** How an attribute resolves at one level of the path. */
export type InheritanceCell =
  /** The attribute belongs to a level further down */
  | { state: 'not_allowed' }
  /** The level that defines the attribute holds the value */
  | { state: 'set'; resolved: LevelValue }
  | { state: 'inherited'; resolved: LevelValue }
  /** A value of its own below the defining level; `replaced` is what it would inherit */
  | { state: 'override'; resolved: LevelValue; replaced: LevelValue | undefined }
  /** A required value nobody has set */
  | { state: 'missing' }
  /** No value, and none is required */
  | { state: 'empty' };

export type InheritanceState = InheritanceCell['state'];

export type InheritanceRow = {
  attribute: Attribute;
  /** The level that defines the attribute, 0 for the root */
  owner: number;
  /** One per level of the path, from the root to the open record */
  cells: InheritanceCell[];
  hasOverride: boolean;
  /** Whether an override of the path has not been confirmed */
  hasUnreviewedOverride: boolean;
  hasGap: boolean;
};

export type InheritanceSection = { level: number; rows: InheritanceRow[] };

const isEmpty = (value: unknown) =>
  value === null ||
  value === undefined ||
  value === '' ||
  (Array.isArray(value) && value.length === 0);

/**
 * How each attribute resolves at every level from the root to the open record, by the level that
 * defines it. Attributes defined below the open record are left out.
 */
export const buildInheritance = ({
  path,
  levels,
  attributes,
  values,
  required
}: {
  /** From the root to the open record */
  path: readonly Pick<EntityTreeItem, 'id'>[];
  levels: VariantDefinition['levels'];
  /** In the order to list them; one that is repeated is listed once */
  attributes: readonly Attribute[];
  /** What each record of the path resolves to, in the order of the path */
  values: readonly (readonly LevelValue[])[];
  /** The attributes the open record needs a value for and has none */
  required: ReadonlySet<string>;
}): InheritanceSection[] => {
  const resolved = values.map(
    list =>
      new Map(list.filter(item => !isEmpty(item.value)).map(item => [item.attribute_id, item]))
  );
  const unique = [...new Map(attributes.map(attribute => [attribute.id, attribute])).values()];

  const rowOf = (attribute: Attribute): InheritanceRow => {
    const owner = ownerLevel(levels, attribute.id);
    const at = (level: number) => resolved[level]?.get(attribute.id);
    const hasGap = required.has(attribute.id) && at(path.length - 1) === undefined;
    const cells = path.map((record, level): InheritanceCell => {
      if (level < owner) return { state: 'not_allowed' };
      const value = at(level);
      if (value === undefined) return { state: hasGap ? 'missing' : 'empty' };
      if (value.from.entity_id !== record.id) return { state: 'inherited', resolved: value };
      return level === owner
        ? { state: 'set', resolved: value }
        : { state: 'override', resolved: value, replaced: at(level - 1) };
    });
    return {
      attribute,
      owner,
      cells,
      hasOverride: cells.some(cell => cell.state === 'override'),
      hasUnreviewedOverride: cells.some(
        cell => cell.state === 'override' && cell.resolved.review === null
      ),
      hasGap
    };
  };

  const rows = unique.map(rowOf);
  return path
    .map((_, level) => ({ level, rows: rows.filter(row => row.owner === level) }))
    .filter(section => section.rows.length > 0);
};

/**
 * The attributes a channel requires and the record lacks, for the locale and scope shown. Shared
 * and catalog content is held to what any channel requires.
 */
export const requiredGaps = (
  issues: readonly {
    attribute_id: string;
    code: string;
    locale: string | null;
    channel: string | null;
  }[],
  locale: string,
  { channel }: ContentScope
) =>
  new Set(
    issues
      .filter(
        issue =>
          issue.code === 'required' &&
          (issue.locale === null || issue.locale === locale) &&
          (channel === unscoped || issue.channel === channel)
      )
      .map(issue => issue.attribute_id)
  );

/**
 * What stops an override from being reset here: another source than a person wrote it, or it is
 * set for another locale or scope than the one shown, where others may rely on it.
 */
export const resetObstacle = (
  { from }: LevelValue,
  cell: ContentScope & { locale: string }
): 'source' | 'place' | null => {
  if (from.source !== UI_SOURCE) return 'source';
  return from.locale === cell.locale && scopeId(from) === scopeId(cell) ? null : 'place';
};
