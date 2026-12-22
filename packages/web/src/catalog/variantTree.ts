import type { Attribute } from '@hyllahq/api-types/attributesContract';
import type { EntityTreeItem } from '@hyllahq/api-types/entitiesContract';
import type { VariantDefinition } from '@hyllahq/api-types/variantDefinitionsContract';
import { t } from '../i18n/i18n';

type Level = VariantDefinition['levels'][number];

/** The level that owns an attribute: 1 for the children of the root, 0 for the root itself. */
export const ownerLevel = (levels: readonly Level[], attributeId: string) => {
  const index = levels.findIndex(
    level => level.axes.includes(attributeId) || level.attributes.includes(attributeId)
  );
  return index + 1;
};

/** The name of a level of the tree: its axes, or the model for the root. */
export const levelNameOf = (
  { levels }: Pick<VariantDefinition, 'levels'>,
  attributes: readonly Attribute[],
  level: number
) =>
  level === 0
    ? t('common.model')
    : (levels[level - 1]?.axes
        .map(id => attributes.find(attribute => attribute.id === id)?.label ?? id)
        .join(' · ') ?? '');

export const childrenOf = (items: readonly EntityTreeItem[], id: string) =>
  items.filter(item => item.parent_id === id);

/** The record's parents, nearest first, up to the root. */
export const ancestorsOf = (items: readonly EntityTreeItem[], id: string) => {
  const byId = new Map(items.map(item => [item.id, item]));
  const result: EntityTreeItem[] = [];
  for (
    let parent = byId.get(byId.get(id)?.parent_id ?? '');
    parent !== undefined;
    parent = byId.get(parent.parent_id ?? '')
  ) {
    result.push(parent);
  }
  return result;
};

/** The record and everything below it. */
export const descendantsOf = (items: readonly EntityTreeItem[], id: string) => {
  const ids = new Set([id]);
  for (const item of items) {
    if (item.parent_id !== null && ids.has(item.parent_id)) ids.add(item.id);
  }
  return ids;
};

/** Parents a variant can move to: one level up, and not itself or anything below it. */
export const moveTargets = (items: readonly EntityTreeItem[], id: string) => {
  const item = items.find(candidate => candidate.id === id);
  if (!item || item.level === 0) return [];
  const below = descendantsOf(items, id);
  return items.filter(
    candidate =>
      candidate.level === item.level - 1 &&
      candidate.id !== item.parent_id &&
      !below.has(candidate.id)
  );
};

export type AxisOption = { code: string; label: string };

/** The choices of a select axis, without the retired ones; undefined for other types. */
export const axisOptions = (attribute: Attribute | undefined): AxisOption[] | undefined => {
  if (attribute?.type !== 'select') return undefined;
  return attribute.config.options
    .filter(option => !option.retired)
    .map(option => ({ code: option.code, label: option.label }));
};

export type MatrixCell =
  | {
      kind: 'exists';
      row: string;
      column: string;
      id: string;
      status: EntityTreeItem['status'];
    }
  | { kind: 'missing'; row: string; column: string; parentId: string | null };

export type Matrix = {
  rowAxis: string;
  columnAxis: string;
  columns: AxisOption[];
  rows: { option: AxisOption; id: string | null; cells: MatrixCell[] }[];
};

/**
 * Rows are the options of the first level's axis and columns those of the second, for a definition
 * of two levels with one select axis each. Anything else has no matrix. A row with no record yet
 * has no parent to create sizes under, so its cells are missing with a null parent.
 */
export const buildMatrix = (
  definition: Pick<VariantDefinition, 'levels'>,
  attributes: readonly Attribute[],
  items: readonly EntityTreeItem[]
): Matrix | null => {
  const [first, second] = definition.levels;
  if (definition.levels.length !== 2 || !first || !second) return null;
  if (first.axes.length !== 1 || second.axes.length !== 1) return null;
  const rowAxis = first.axes[0]!;
  const columnAxis = second.axes[0]!;
  const rowOptions = axisOptions(attributes.find(attribute => attribute.id === rowAxis));
  const columnOptions = axisOptions(attributes.find(attribute => attribute.id === columnAxis));
  if (!rowOptions || !columnOptions) return null;

  return {
    rowAxis,
    columnAxis,
    columns: columnOptions,
    rows: rowOptions.map(option => {
      const row = items.find(item => item.level === 1 && item.axis_values[rowAxis] === option.code);
      return {
        option,
        id: row?.id ?? null,
        cells: columnOptions.map((column): MatrixCell => {
          const cell = row
            ? items.find(
                item => item.parent_id === row.id && item.axis_values[columnAxis] === column.code
              )
            : undefined;
          return cell
            ? {
                kind: 'exists',
                row: option.code,
                column: column.code,
                id: cell.id,
                status: cell.status
              }
            : {
                kind: 'missing',
                row: option.code,
                column: column.code,
                parentId: row?.id ?? null
              };
        })
      };
    })
  };
};

/** "Moss · M": the axis values of a variant, in level order, as labels where the axis has options. */
export const variantLabel = (
  item: EntityTreeItem,
  items: readonly EntityTreeItem[],
  attributes: readonly Attribute[]
) => {
  const labelOf = (entry: EntityTreeItem) =>
    Object.entries(entry.axis_values).map(([attributeId, value]) => {
      const option = axisOptions(attributes.find(attribute => attribute.id === attributeId))?.find(
        candidate => candidate.code === value
      );
      return option?.label ?? String(value);
    });
  return [...ancestorsOf(items, item.id).reverse(), item].flatMap(labelOf).join(' · ');
};
