import type { VariantDefinition } from '@hyllahq/api-types/variantDefinitionsContract';

export type Levels = VariantDefinition['levels'];

/** The level that owns an attribute: 0 for the root, 1 for the children of the root, and so on. */
export const levelOf = (levels: Levels, attributeId: string) =>
  levels.findIndex(
    level => level.axes.includes(attributeId) || level.attributes.includes(attributeId)
  ) + 1;

export const isAxis = (levels: Levels, attributeId: string) =>
  levels.some(level => level.axes.includes(attributeId));

const without = (levels: Levels, ids: readonly string[]): Levels =>
  levels.map(level => ({
    axes: level.axes.filter(id => !ids.includes(id)),
    attributes: level.attributes.filter(id => !ids.includes(id))
  }));

/** Moves an attribute to a level; 0 is the root, which owns whatever no level does. */
export const setAttributeLevel = (levels: Levels, attributeId: string, level: number): Levels =>
  without(levels, [attributeId]).map((candidate, index) =>
    index === level - 1
      ? { ...candidate, attributes: [...candidate.attributes, attributeId] }
      : candidate
  );

/** Replaces the axes of a level. An attribute that becomes an axis leaves the level that owned it. */
export const setAxes = (levels: Levels, index: number, axes: string[]): Levels =>
  without(levels, axes).map((candidate, position) =>
    position === index ? { ...candidate, axes } : candidate
  );

/** Adds a level below the last one. */
export const addLevel = (levels: Levels, axes: string[]): Levels => [
  ...without(levels, axes),
  { axes, attributes: [] }
];

/** Removes a level; the attributes it owned go back to the root. */
export const removeLevel = (levels: Levels, index: number): Levels =>
  levels.filter((_, position) => position !== index);

export const sameLevels = (a: Levels, b: Levels) =>
  a.length === b.length &&
  a.every(
    (level, index) =>
      level.axes.join() === b[index]?.axes.join() &&
      level.attributes.join() === b[index]?.attributes.join()
  );
