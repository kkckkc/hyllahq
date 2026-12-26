import type { ModelCriteria, ModelDocument } from '@hyllahq/api-types/modelTransferContract';
import { isDeepStrictEqual } from 'node:util';
import type { DatabaseAdapter } from '../../db/database';
import { itemKeys, keyed } from './diffModel';

/** What the criteria refer to that the workspace does not have, in words for the report. */
export const missingReferences = async (
  db: DatabaseAdapter,
  workspace: string,
  { entity_type, record_filter }: ModelCriteria
) => {
  const type = await db.entities.getEntityTypeByCode(workspace, entity_type);
  if (!type) return [`Entity type '${entity_type}' was not found`];
  const codes = (rows: readonly { code: string }[]) => new Set(rows.map(row => row.code));
  const known = {
    Attribute: codes(await db.attributes.listAttributes(workspace, true)),
    Family: codes(await db.entities.listFamilies(workspace, type.id)),
    Catalog: codes(await db.catalogs.listCatalogs(workspace)),
    Channel: codes(await db.locales.listChannels(workspace)),
    Locale: codes(await db.locales.listLocales(workspace)),
    'Identifier type': codes(await db.entities.listIdentifierTypes(workspace))
  };
  const missing = new Set<string>();
  const need = (what: keyof typeof known, code: string | undefined) => {
    // '' stands for no locale in particular
    if (code && !known[what].has(code)) missing.add(`${what} '${code}' was not found`);
  };
  for (const condition of record_filter.conditions) {
    if (condition.field === 'attribute') need('Attribute', condition.attribute);
    if (condition.field === 'family') for (const code of condition.values) need('Family', code);
    if (condition.field === 'catalog') for (const code of condition.values) need('Catalog', code);
    // Records can have an identifier in a system without a type; lacking one then says nothing
    if (condition.field === 'identifier' && condition.op === 'is_empty') {
      need('Identifier type', condition.system);
    }
    if ('channel' in condition) need('Channel', condition.channel);
    if ('locale' in condition) need('Locale', condition.locale);
  }
  return [...missing];
};

/**
 * Takes the criteria that ask for records this workspace does not have out of the document, so
 * that those here stay as they are. Records are not part of a model, so nobody could solve it.
 * Returns a note for each.
 */
export const leaveOutRecordCriteria = async (
  db: DatabaseAdapter,
  workspace: string,
  current: ModelDocument,
  incoming: ModelDocument
) => {
  const mine = keyed(current, 'categories');
  const attributes = new Map([...keyed(current, 'attributes'), ...keyed(incoming, 'attributes')]);
  const notes: string[] = [];
  for (const category of incoming.categories ?? []) {
    const { criteria } = category;
    const key = itemKeys.categories(category);
    if (!criteria || isDeepStrictEqual(criteria, mine.get(key)?.criteria)) continue;
    const ids = new Set(
      criteria.record_filter.conditions.flatMap(condition => {
        if (condition.field !== 'attribute') return [];
        if (attributes.get(condition.attribute)?.type !== 'entity_reference') return [];
        const asked =
          'values' in condition
            ? condition.values
            : 'value' in condition
              ? [condition.value].flat()
              : [];
        return asked.filter(one => typeof one === 'string');
      })
    );
    if (ids.size === 0) continue;
    if ((await db.entities.getEntities(workspace, [...ids])).length === ids.size) continue;
    delete category.criteria;
    notes.push(
      `The criteria of the category '${category.label}' (${key}) are not imported, as they ask ` +
        'for records that this workspace does not have. ' +
        (mine.has(key) ? 'It stays as it is here' : 'It becomes a manual category')
    );
  }
  return notes;
};
