import type { ColumnMapping } from '@hyllahq/api-types/transfersContract';

type Parsed = Extract<ColumnMapping, { kind: string }>;

export type AttributeColumn =
  Exclude<ColumnMapping, Parsed> | Extract<ColumnMapping, { kind?: 'attribute' }>;
export type CategoryColumn = Extract<ColumnMapping, { kind: 'category' }>;
export type RelationColumn = Extract<ColumnMapping, { kind: 'relation' }>;
export type ParentColumn = Extract<ColumnMapping, { kind: 'parent' }>;

export type AssetColumn = Extract<ColumnMapping, { kind: 'asset' }>;

/** A column without a kind maps an attribute value; saved sources predate the other kinds. */
export const isAttributeColumn = (column: ColumnMapping): column is AttributeColumn =>
  column.kind === undefined || column.kind === 'attribute';
export const isCategoryColumn = (column: ColumnMapping): column is CategoryColumn =>
  column.kind === 'category';
export const isRelationColumn = (column: ColumnMapping): column is RelationColumn =>
  column.kind === 'relation';
export const isParentColumn = (column: ColumnMapping): column is ParentColumn =>
  column.kind === 'parent';

export const isAssetColumn = (column: ColumnMapping): column is AssetColumn =>
  column.kind === 'asset';

/** A column with the defaults its schema gives, which saved sources may lack. */
export const withDefaults = (column: ColumnMapping) => {
  if (isAttributeColumn(column)) {
    return {
      ...column,
      locale: column.locale ?? '*',
      catalog: column.catalog ?? '*',
      channel: column.channel ?? '*'
    };
  }
  if (isRelationColumn(column)) return { ...column, direction: column.direction ?? 'outgoing' };
  return column;
};
