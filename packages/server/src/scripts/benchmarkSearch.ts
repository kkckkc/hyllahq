/**
 * Times record search and facet counts on a large SQLite workspace, in a throwaway database.
 * `pnpm --filter @hyllahq/server benchmark:search` seeds 100 000 records with 20 values each.
 */
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { createDatabase } from '../db/factory';
import type { EntitySearchFilter } from '../domain/entities/db/entitiesDatabase';

const RECORDS = Number(process.env['BENCHMARK_RECORDS'] ?? 100_000);
const SELECTS = 10;
const NUMBERS = 5;
const TEXTS = 5;
const now = new Date();

const directory = await mkdtemp(join(tmpdir(), 'hyllahq-benchmark-'));
const path = join(directory, 'benchmark.db');
const db = await createDatabase({ driver: 'sqlite', path });

const type = randomUUID();
const family = randomUUID();
const group = randomUUID();
const stamps = { created_at: now, updated_at: now };
const owned = { workspace_id: 'default', sort_order: 0, ...stamps };
await db.entities.createEntityType({
  ...owned,
  id: type,
  code: 'product',
  label: 'Product',
  plugin: null
});
await db.entities.createFamily({
  ...owned,
  id: family,
  entity_type_id: type,
  code: 'default',
  label: 'Default',
  is_default: true
});
await db.attributes.createGroup({
  ...owned,
  id: group,
  code: 'all',
  label: 'All',
  scope_kind: 'global',
  scope_id: null,
  sources: null
});
await db.entities.setEntityTypeGroups('default', type, [group]);

const attribute = async (code: string, kind: 'text' | 'number') => {
  const id = randomUUID();
  await db.attributes.createAttribute({
    ...owned,
    id,
    code,
    label: code,
    description: '',
    type: kind,
    config: {},
    localizable: false,
    scopable: false,
    key_attribute: false,
    overridable: false,
    sources: null,
    scope_kind: 'global',
    scope_id: null,
    archived: false
  });
  await db.attributes.setAttributeGroups('default', id, [group]);
  return id;
};
const named = async (prefix: string, count: number, kind: 'text' | 'number') => {
  const ids: string[] = [];
  for (let index = 0; index < count; index++) {
    ids.push(await attribute(`${prefix}_${index}`, kind));
  }
  return ids;
};
const selects = await named('select', SELECTS, 'text');
const numbers = await named('number', NUMBERS, 'number');
const texts = await named('text', TEXTS, 'text');

// Rows are written directly: going through the value service would take hours
const raw = new Database(path);
const insertEntity = raw.prepare(`INSERT INTO entity (id, workspace_id, entity_type_id, family_id,
  status, created_at, updated_at) VALUES (?, 'default', ?, ?, ?, ?, ?)`);
const insertValue = raw.prepare(`INSERT INTO search_value (workspace_id, entity_id, root_id,
  attribute_id, locale, channel, value_key, text, number)
  VALUES ('default', ?, ?, ?, '', '', ?, ?, ?)`);
const words = [
  'oak',
  'pine',
  'steel',
  'linen',
  'wool',
  'glass',
  'stone',
  'cotton',
  'brass',
  'cork'
];
const statuses = ['draft', 'active', 'archived'];
const started = performance.now();
raw.transaction(() => {
  for (let index = 0; index < RECORDS; index++) {
    const id = randomUUID();
    const at = new Date(now.getTime() + index).toISOString();
    insertEntity.run(id, type, family, statuses[index % 3], at, at);
    for (const [offset, select] of selects.entries()) {
      const code = `option_${(index * (offset + 7)) % 20}`;
      insertValue.run(id, id, select, code, code, null);
    }
    for (const [offset, number] of numbers.entries()) {
      insertValue.run(id, id, number, null, null, (index * (offset + 13)) % 10_000);
    }
    for (const [offset, text] of texts.entries()) {
      const value = `${words[(index + offset) % 10]} ${words[(index * 3) % 10]} item ${index}`;
      insertValue.run(id, id, text, value, value, null);
    }
  }
})();
raw.close();
console.log(
  `Seeded ${RECORDS} records and ${RECORDS * (SELECTS + NUMBERS + TEXTS)} values ` +
    `in ${Math.round((performance.now() - started) / 1000)} s`
);

const base: EntitySearchFilter = { entity_type_id: type, limit: 25, offset: 0 };
const select = (index: number, ...values: string[]) => ({
  attribute_id: selects[index]!,
  values
});
const range = { attribute_id: numbers[0]!, min: '100', max: '600' };

const time = async (label: string, run: () => Promise<unknown>) => {
  const times: number[] = [];
  for (let round = 0; round < 3; round++) {
    const start = performance.now();
    await run();
    times.push(performance.now() - start);
  }
  console.log(`${label.padEnd(44)} ${Math.round(times.toSorted((a, b) => a - b)[1]!)} ms`);
};
const search = (label: string, filter: Partial<EntitySearchFilter>) =>
  time(label, () => db.entities.searchEntities('default', { ...base, ...filter }));
const facet = (label: string, id: string, filter: Partial<EntitySearchFilter> = {}) =>
  time(label, () => db.entities.countFacets('default', { ...base, ...filter }, [id]));

await search('list, no filter', {});
await search('one option', { attribute_filters: [select(0, 'option_3')] });
await search('two options and a range', {
  attribute_filters: [select(0, 'option_3', 'option_4'), select(1, 'option_8'), range]
});
await search('text, rare', { q: 'item 4242' });
await search('text, common', { q: 'linen' });
await time('quick search, rare', () =>
  db.entities.quickSearchEntities('default', { q: 'item 4242', limit: 8 })
);
await time('quick search, common', () =>
  db.entities.quickSearchEntities('default', { q: 'linen', limit: 8 })
);
await facet('facet: status', 'status');
await facet('facet: attribute, no filter', selects[2]!);
await facet('facet: attribute, narrowed', selects[2]!, {
  attribute_filters: [select(0, 'option_3'), range]
});

await db.core.close();
await rm(directory, { recursive: true, force: true });
