import type {
  ModelCatalogCriterion,
  ModelCriteria,
  ModelDocument
} from '@hyllahq/api-types/modelTransferContract';
import { isDeepStrictEqual } from 'node:util';
import type { DatabaseAdapter } from '../../db/database';
import { itemKeys, keyed } from './diffModel';

/** What the criteria refer to that the workspace does not have, in words for the report. */
export const missingReferences = async (
  db: DatabaseAdapter,
  workspace: string,
  { entity_type, record_filter }: ModelCriteria | ModelCatalogCriterion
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
  const { conditions } = record_filter as ModelCatalogCriterion['record_filter'];
  const trees = codes(await db.categories.listTrees(workspace));
  for (const condition of conditions) {
    if (condition.field === 'uncategorized' && !trees.has(condition.tree)) {
      missing.add(`Category tree '${condition.tree}' was not found`);
    }
    if (condition.field === 'category') {
      for (const { tree, code } of condition.values) {
        const found = (await db.categories.listCategories(workspace, tree)).some(
          category => category.code === code
        );
        if (!found) missing.add(`Category '${tree}/${code}' was not found`);
      }
    }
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
  const attributes = new Map([...keyed(current, 'attributes'), ...keyed(incoming, 'attributes')]);
  const asksMissingRecords = async ({ record_filter }: ModelCriteria | ModelCatalogCriterion) => {
    const { conditions } = record_filter as ModelCatalogCriterion['record_filter'];
    const ids = new Set(
      conditions.flatMap(condition => {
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
    return ids.size > 0 && (await db.entities.getEntities(workspace, [...ids])).length < ids.size;
  };
  const notes: string[] = [];
  const mine = keyed(current, 'categories');
  for (const category of incoming.categories ?? []) {
    const { criteria } = category;
    const key = itemKeys.categories(category);
    if (!criteria || isDeepStrictEqual(criteria, mine.get(key)?.criteria)) continue;
    if (!(await asksMissingRecords(criteria))) continue;
    delete category.criteria;
    notes.push(
      `The criteria of the category '${category.label}' (${key}) are not imported, as they ask ` +
        'for records that this workspace does not have. ' +
        (mine.has(key) ? 'It stays as it is here' : 'It becomes a manual category')
    );
  }
  const myCatalogs = keyed(current, 'catalogs');
  for (const catalog of incoming.catalogs ?? []) {
    const { criteria, code } = catalog;
    if (!criteria || isDeepStrictEqual(criteria, myCatalogs.get(code)?.criteria)) continue;
    const missing = await Promise.all(criteria.map(asksMissingRecords));
    if (!missing.includes(true)) continue;
    delete catalog.criteria;
    notes.push(
      `The conditions of the catalog '${catalog.label}' (${code}) are not imported, as they ask ` +
        'for records that this workspace does not have. ' +
        (myCatalogs.has(code) ? 'It stays as it is here' : 'It becomes a catalog filled by hand')
    );
  }
  const myChannels = keyed(current, 'channels');
  for (const channel of incoming.channels ?? []) {
    const { criteria, code } = channel;
    if (!criteria || isDeepStrictEqual(criteria, myChannels.get(code)?.criteria)) continue;
    const missing = await Promise.all(criteria.map(asksMissingRecords));
    if (!missing.includes(true)) continue;
    delete channel.criteria;
    notes.push(
      `The conditions of the channel '${channel.label}' (${code}) are not imported, as they ask ` +
        'for records that this workspace does not have. ' +
        (myChannels.has(code) ? 'It stays as it is here' : 'It sends everything in its catalog')
    );
  }
  return notes;
};
