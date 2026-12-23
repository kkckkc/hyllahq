import { createHash } from 'node:crypto';
import {
  type ColumnMapping,
  CSV_LIST_SEPARATOR,
  type CreateRecords
} from '@hyllahq/api-types/transfersContract';
import type { DatabaseAdapter } from '../../db/database';
import { isCategorizable } from '../categories/classificationService';
import type { AttributeDb } from '../attributes/db/attributesDatabase';
import {
  IdentifierTypeError,
  requireIdentifierSystem
} from '../externalIdentifiers/identifierService';
import { unprotectField } from './csv';
import {
  type AttributeColumn,
  isAssetColumn,
  isAttributeColumn,
  isCategoryColumn,
  isParentColumn,
  isRelationColumn
} from './columnKinds';
import { cellToValue } from './csvValues';
import type { Cell } from './importRecords';

/** A cell that the mapping of its column cannot turn into a value; reported on its record. */
export class MappingError extends Error {
  constructor(
    readonly code:
      | 'unmapped_value'
      | 'unknown_reference'
      | 'unknown_category'
      | 'unknown_relation_target'
      | 'unknown_parent',
    message: string
  ) {
    super(message);
  }
}

/** A mapping the schema does not allow; the import is refused before it starts. */
export class MappingProblem extends Error {}

type AttributeShape = Pick<AttributeDb, 'type' | 'config' | 'code'>;

type MappedColumn = Pick<AttributeColumn, 'value_map' | 'reference_system'>;

const isMultiple = (attribute: AttributeShape) =>
  (attribute.config as { multiple?: boolean } | null)?.multiple === true;

const optionCodes = (attribute: AttributeShape) =>
  new Set(
    ((attribute.config as { options?: { code: string }[] } | null)?.options ?? []).map(
      option => option.code
    )
  );

export const list = (cell: string) =>
  cell
    .split(CSV_LIST_SEPARATOR)
    .map(item => item.trim())
    .filter(item => item !== '');

/** The items of a cell that lists codes, identifiers or URLs; empty for an empty cell. */
export const cellItems = (cell: Cell): string[] => {
  if (cell.kind === 'csv') return list(unprotectField(cell.text));
  if (cell.kind === 'absent') return [];
  const { value } = cell;
  if (typeof value === 'string') return list(value);
  if (Array.isArray(value) && value.every(item => typeof item === 'string')) {
    return (value as string[]).map(item => item.trim()).filter(item => item !== '');
  }
  if (value === null) return [];
  throw new MappingError('unknown_reference', 'Expected a text or a list of texts');
};

/** The option codes of upstream codes, through a value map. */
const translateCodes = (map: Record<string, string>, codes: readonly string[]) =>
  codes.map(code => {
    const mapped = map[code];
    if (mapped === undefined) {
      throw new MappingError('unmapped_value', `'${code}' has no option in the value map`);
    }
    return mapped;
  });

/** The ids of the records upstream identifiers in a system name. */
const lookupReferences = async (
  db: DatabaseAdapter,
  workspaceId: string,
  system: string,
  keys: readonly string[]
) => {
  const ids: string[] = [];
  for (const key of keys) {
    const id = await db.externalIdentifiers.findEntityId(workspaceId, system, key);
    if (id === null) {
      throw new MappingError('unknown_reference', `No record has ${system} identifier '${key}'`);
    }
    ids.push(id);
  }
  return ids;
};

/**
 * The value a cell gives an attribute through the mapping of its column: upstream codes are
 * translated to option codes, and references named by an external identifier are looked up.
 * Cells the mapping does not touch are read by `cellToValue`. Call only for a non-empty cell.
 */
export const mapCell = async (
  db: DatabaseAdapter,
  workspaceId: string,
  attribute: AttributeShape,
  column: MappedColumn,
  raw: string
): Promise<unknown> => {
  if (column.value_map !== undefined) {
    const cell = unprotectField(raw);
    return attribute.type === 'multi_select'
      ? translateCodes(column.value_map, list(cell))
      : translateCodes(column.value_map, [cell.trim()])[0];
  }
  if (column.reference_system !== undefined) {
    const cell = unprotectField(raw);
    const multiple = isMultiple(attribute);
    const ids = await lookupReferences(
      db,
      workspaceId,
      column.reference_system,
      multiple ? list(cell) : [cell.trim()]
    );
    return multiple ? ids : ids[0];
  }
  return cellToValue(attribute, raw);
};

const isStringList = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every(item => typeof item === 'string');

/**
 * The value a property of a pushed JSON record gives an attribute. A string is read as a CSV cell
 * would be; a list of strings is translated or looked up item by item where the column maps codes
 * or references; any other value is taken as the value API takes it. Call only for a non-empty
 * value.
 */
export const mapJsonValue = async (
  db: DatabaseAdapter,
  workspaceId: string,
  attribute: AttributeShape,
  column: MappedColumn,
  value: unknown
): Promise<unknown> => {
  if (typeof value === 'string') return mapCell(db, workspaceId, attribute, column, value);
  if (column.value_map === undefined && column.reference_system === undefined) return value;
  if (!isStringList(value)) {
    throw new MappingError(
      column.value_map === undefined ? 'unknown_reference' : 'unmapped_value',
      'Expected a code or a list of codes'
    );
  }
  const codes = value.map(item => item.trim());
  return column.value_map !== undefined
    ? translateCodes(column.value_map, codes)
    : lookupReferences(db, workspaceId, column.reference_system as string, codes);
};

/** Whether a pushed value is empty, so it removes the source's own value. */
export const isEmptyJsonValue = (value: unknown) =>
  value === null ||
  (typeof value === 'string' && value.trim() === '') ||
  (Array.isArray(value) && value.length === 0);

type Mapping = {
  match: { column: string; system: string };
  columns: ColumnMapping[];
  create?: CreateRecords | null;
};

/**
 * Checks a mapping against the schema: every column maps to an attribute that is in use, with a
 * locale and a channel or catalog exactly where the attribute has them, no two columns write the same value,
 * value maps target options and references name a system. Throws a `MappingProblem`.
 */
export const checkMapping = async (db: DatabaseAdapter, workspaceId: string, mapping: Mapping) => {
  const targets = new Set<string>();
  let parents = 0;
  for (const column of mapping.columns) {
    const problem = (message: string) =>
      new MappingProblem(`Column '${column.column}': ${message}`);
    if (column.column.trim() === mapping.match.column.trim()) {
      throw problem('it holds the identifier of the record');
    }
    if (isCategoryColumn(column)) {
      if ((await db.categories.getTree(workspaceId, column.tree_code)) === null) {
        throw problem(`category tree ${column.tree_code} not found`);
      }
      // Only an import that creates records says which type its records have
      const type = mapping.create?.entity_type_id;
      if (type !== undefined && !(await isCategorizable(db, workspaceId, type))) {
        throw problem('records of this type cannot be placed in categories');
      }
      continue;
    }
    if (isRelationColumn(column)) {
      const type = await db.relations.getType(workspaceId, column.relation_type_code);
      if (type === null) throw problem(`relation type ${column.relation_type_code} not found`);
      continue;
    }
    if (isAssetColumn(column)) {
      if ((await db.assetLinks.getRole(workspaceId, column.role_code)) === null) {
        throw problem(`asset role ${column.role_code} not found`);
      }
      continue;
    }
    if (isParentColumn(column)) {
      parents += 1;
      if (parents > 1) throw problem('only one column can hold the parent');
      continue;
    }
    const locale = column.locale ?? '*';
    const catalog = column.catalog ?? '*';
    const channel = column.channel ?? '*';
    const attribute = await db.attributes.getAttribute(workspaceId, column.attribute_id);
    if (attribute === null || attribute.archived) throw problem('attribute not found');
    if (attribute.localizable !== (locale !== '*')) {
      throw problem(
        `${attribute.code} ${attribute.localizable ? 'needs a locale' : 'is not localizable'}`
      );
    }
    if (attribute.scopable !== (catalog !== '*' || channel !== '*')) {
      throw problem(
        `${attribute.code} ${
          attribute.scopable
            ? 'needs a channel or a catalog'
            : 'does not vary by channel and catalog'
        }`
      );
    }
    if (catalog !== '*' && channel !== '*') throw problem('it names both a catalog and a channel');
    const target = `${attribute.id}:${locale}:${catalog}:${channel}`;
    if (targets.has(target)) {
      throw problem(
        `another column already sets ${attribute.code} at this locale, catalog and channel`
      );
    }
    targets.add(target);

    if (column.value_map !== undefined) {
      if (attribute.type !== 'select' && attribute.type !== 'multi_select') {
        throw problem('only select attributes take a value map');
      }
      const codes = optionCodes(attribute);
      for (const [from, to] of Object.entries(column.value_map)) {
        if (!codes.has(to)) {
          throw problem(`'${from}' maps to '${to}', which is not an option of ${attribute.code}`);
        }
      }
    }
    if (column.reference_system !== undefined && attribute.type !== 'entity_reference') {
      throw problem('only entity references are matched by an identifier system');
    }
    if (column.value_map !== undefined && column.reference_system !== undefined) {
      throw problem('a column has a value map or a reference system, not both');
    }
  }

  const create = mapping.create;
  if (create) {
    const type = await db.entities.getEntityType(workspaceId, create.entity_type_id);
    if (type === null) throw new MappingProblem('The entity type of new records is not found');
    const family = await db.entities.getFamily(workspaceId, create.family_id);
    if (family === null || family.entity_type_id !== type.id) {
      throw new MappingProblem('The family of new records is not a family of their type');
    }
    try {
      await requireIdentifierSystem(db, workspaceId, type.id, mapping.match.system);
    } catch (error) {
      if (error instanceof IdentifierTypeError) throw new MappingProblem(error.message);
      throw error;
    }
    for (const code of create.catalog_codes) {
      if ((await db.catalogs.getCatalog(workspaceId, code)) === null) {
        throw new MappingProblem(`Catalog ${code} not found`);
      }
    }
  }
};

const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');

/** Identifies a mapping, so rows are applied again once it changes. */
export const mappingHash = (mapping: Mapping) =>
  sha256(
    JSON.stringify({
      match: mapping.match,
      columns: mapping.columns.map(column =>
        !isAttributeColumn(column)
          ? column
          : {
              column: column.column,
              attribute_id: column.attribute_id,
              locale: column.locale ?? '*',
              catalog: column.catalog ?? '*',
              channel: column.channel ?? '*',
              value_map:
                column.value_map === undefined
                  ? null
                  : Object.entries(column.value_map).sort(([a], [b]) =>
                      a < b ? -1 : a > b ? 1 : 0
                    ),
              reference_system: column.reference_system ?? null
            }
      ),
      create: mapping.create ?? null
    })
  );

/** Identifies what a record asks under a mapping: its key and the fingerprints of its cells. */
export const rowHash = (mapping: string, key: string, cells: readonly unknown[]) =>
  sha256(JSON.stringify([mapping, key, cells]));
