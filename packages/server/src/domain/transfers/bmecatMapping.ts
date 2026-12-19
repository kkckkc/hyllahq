import type { ImportPayload } from '@hyllahq/api-types/transfersContract';
import type { AttributeDb } from '../attributes/db/attributesDatabase';
import type { CategoryTreeDb } from '../categories/db/categoriesDatabase';

type Column = ImportPayload['columns'][number];

/** The ETIM column of the classification of an article, which gives it the family of its class. */
export const BMECAT_CLASS_COLUMN = 'etim_category';

/** The code of the attribute a feature column fills: `EF000001`, `EF000001:from` or `:to`. */
const attributeFor = (field: string, attributes: readonly AttributeDb[]) => {
  const [feature, part] = field.split(':');
  const prefix = `etim_${feature!.toLowerCase()}`;
  return attributes.find(attribute => {
    if (part !== undefined)
      return attribute.code.startsWith(prefix) && attribute.code.endsWith(`_${part}`);
    return (
      attribute.code === prefix ||
      (attribute.code.startsWith(`${prefix}_`) && !/_(from|to)$/.test(attribute.code))
    );
  });
};

/**
 * What an import of a BMEcat catalog adds to the mapping of its import source: the column of the
 * ETIM class, and a column for each ETIM feature of the catalog that has an attribute. Features
 * the source already maps, or that no class made an attribute of, are not added; the latter are
 * returned so the user can activate their classes.
 */
export const etimColumns = (
  fields: readonly string[],
  mapped: readonly Column[],
  attributes: readonly AttributeDb[],
  trees: readonly CategoryTreeDb[]
) => {
  const columns: Column[] = [];
  const skipped: string[] = [];
  const tree = trees.find(item => item.source === 'etim');
  const taken = new Set(
    mapped.map(column => ('attribute_id' in column ? column.attribute_id : ''))
  );
  const named = new Set(mapped.map(column => column.column));
  if (tree && fields.includes(BMECAT_CLASS_COLUMN) && !named.has(BMECAT_CLASS_COLUMN)) {
    columns.push({ kind: 'category', column: BMECAT_CLASS_COLUMN, tree_code: tree.code });
  }
  for (const field of fields.filter(name => /^EF\d{6}(:(from|to))?$/.test(name))) {
    if (named.has(field)) continue;
    const attribute = attributeFor(field, attributes);
    if (attribute === undefined) {
      // A range is filled by its two ends
      const feature = field.split(':')[0]!;
      if (!fields.includes(`${field}:from`) && !skipped.includes(feature)) skipped.push(feature);
    } else if (!taken.has(attribute.id)) {
      taken.add(attribute.id);
      columns.push({
        column: field,
        attribute_id: attribute.id,
        locale: '*',
        catalog: '*',
        channel: '*'
      } as Column);
    }
  }
  return { columns, skipped };
};
