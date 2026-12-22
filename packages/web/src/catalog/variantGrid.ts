import type { Attribute } from '@hyllahq/api-types/attributesContract';
import type { EntityTreeItem } from '@hyllahq/api-types/entitiesContract';
import type { VariantDefinition } from '@hyllahq/api-types/variantDefinitionsContract';
import { axisOptions } from './variantTree';

/** A record of the tree, or a combination the definition offers that has no record yet. */
export type GridNode = {
  key: string;
  /** 0 for the root */
  level: number;
  item: EntityTreeItem | null;
  /** The record a missing node is created under; null for the root */
  parentId: string | null;
  label: string;
  /** The axis values a missing node is created with */
  axes: Record<string, string>;
  children: GridNode[];
  /** For a missing node, how many sellable combinations it stands for */
  offered: number;
};

type Combination = { axes: Record<string, string>; label: string };

/**
 * The combinations a level offers: the product of the choices of its axes. Undefined when an axis
 * is not a choice, since then nothing can be listed ahead of the records.
 */
export const levelCombinations = (
  level: VariantDefinition['levels'][number] | undefined,
  attributes: readonly Attribute[]
): Combination[] | undefined => {
  if (!level || level.axes.length === 0) return undefined;
  let combinations: Combination[] = [{ axes: {}, label: '' }];
  for (const axis of level.axes) {
    const options = axisOptions(attributes.find(attribute => attribute.id === axis));
    if (!options) return undefined;
    combinations = combinations.flatMap(combination =>
      options.map(option => ({
        axes: { ...combination.axes, [axis]: option.code },
        label: combination.label === '' ? option.label : `${combination.label}, ${option.label}`
      }))
    );
  }
  return combinations;
};

/**
 * The tree with the combinations that are offered but missing. Under each record, its children come
 * in the order of the choices, then any record whose values are not among them (a retired choice).
 */
export const buildGrid = (
  definition: Pick<VariantDefinition, 'levels'>,
  attributes: readonly Attribute[],
  items: readonly EntityTreeItem[],
  rootId: string,
  labelOf: (item: EntityTreeItem) => string
): GridNode | null => {
  const root = items.find(item => item.id === rootId);
  if (!root) return null;
  const levels = definition.levels;
  const offeredBelow = (level: number): number =>
    levels
      .slice(level)
      .reduce((total, entry) => total * (levelCombinations(entry, attributes)?.length ?? 1), 1);

  const nodeOf = (item: EntityTreeItem): GridNode => {
    const children = items.filter(candidate => candidate.parent_id === item.id);
    const combinations = levelCombinations(levels[item.level], attributes);
    const matched = new Set<string>();
    const nodes: GridNode[] = [];
    for (const combination of combinations ?? []) {
      const found = children.find(child =>
        Object.entries(combination.axes).every(([axis, code]) => child.axis_values[axis] === code)
      );
      if (found) {
        matched.add(found.id);
        nodes.push(nodeOf(found));
      } else {
        nodes.push({
          key: `missing:${item.id}:${Object.values(combination.axes).join('/')}`,
          level: item.level + 1,
          item: null,
          parentId: item.id,
          label: combination.label,
          axes: combination.axes,
          children: [],
          offered: offeredBelow(item.level + 1)
        });
      }
    }
    for (const child of children) if (!matched.has(child.id)) nodes.push(nodeOf(child));
    return {
      key: item.id,
      level: item.level,
      item,
      parentId: item.parent_id,
      label: labelOf(item),
      axes: {},
      children: nodes,
      offered: 0
    };
  };
  return nodeOf(root);
};

export type GridStats = {
  /** Sellable combinations: records of the last level, and the ones still to create */
  offered: number;
  existing: number;
  missing: number;
  /** The records of the last level below the node, or the node itself */
  leaves: EntityTreeItem[];
  /** Records at or below the node that set values of their own over those above */
  overrides: number;
};

/** What lies at and below a node, counting the last level of the definition as sellable. */
export const statsOf = (node: GridNode, lastLevel: number): GridStats => {
  if (node.item === null) {
    return { offered: node.offered, existing: 0, missing: node.offered, leaves: [], overrides: 0 };
  }
  const own = node.item.overrides;
  if (node.level >= lastLevel) {
    return { offered: 1, existing: 1, missing: 0, leaves: [node.item], overrides: own };
  }
  const total: GridStats = { offered: 0, existing: 0, missing: 0, leaves: [], overrides: own };
  for (const child of node.children) {
    const stats = statsOf(child, lastLevel);
    total.offered += stats.offered;
    total.existing += stats.existing;
    total.missing += stats.missing;
    total.overrides += stats.overrides;
    total.leaves.push(...stats.leaves);
  }
  return total;
};
