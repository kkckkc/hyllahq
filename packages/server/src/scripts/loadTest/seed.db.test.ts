import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import postgres from 'postgres';
import { afterEach, beforeEach, expect, it } from 'vitest';
import type { DbConfig } from '../../config';
import type { DatabaseAdapter } from '../../db/database';
import { createDatabase } from '../../db/factory';
import { refreshAllCompleteness } from '../../domain/completeness/completenessService';
import { rebuildProjection, setValue } from '../../domain/values/valueService';
import { type BulkWriter, createBulkWriter } from './bulkInsert';
import { idOf, productId, seedCatalog, WORKSPACE } from './seed';

const RECORDS = 40;

let config: DbConfig;
let db: DatabaseAdapter;
let writer: BulkWriter;
let cleanup: () => Promise<unknown>;

// The writer opens its own connection, so this cannot use an in-memory database
beforeEach(async () => {
  if (process.env['TEST_DB_DRIVER'] === 'postgres') {
    const url = process.env['TEST_DATABASE_URL']!;
    const schema = `seed_${randomUUID().replaceAll('-', '')}`;
    const admin = postgres(url, { onnotice: () => {} });
    await admin`CREATE SCHEMA ${admin(schema)}`;
    config = { driver: 'postgres', url, schema };
    cleanup = async () => {
      await admin`DROP SCHEMA ${admin(schema)} CASCADE`;
      await admin.end();
    };
  } else {
    const directory = await mkdtemp(join(tmpdir(), 'hyllahq-seed-'));
    config = { driver: 'sqlite', path: join(directory, 'seed.db') };
    cleanup = () => rm(directory, { recursive: true, force: true });
  }
  db = await createDatabase(config);
  writer = createBulkWriter(config);
});

afterEach(async () => {
  await writer.close();
  await db.core.close();
  await cleanup();
});

/** Everything the services derive from the values, in a comparable order. */
const derived = async (ids: string[]) => {
  const outdated = await db.entities.searchEntities(WORKSPACE, {
    entity_type_id: idOf('type', 'product'),
    filter: { match: 'all', conditions: [{ field: 'outdated', locale: 'sv' }] },
    limit: 100,
    offset: 0
  });
  return {
    outdated: outdated.total,
    overview: await db.completeness.overview(WORKSPACE, {}),
    entities: await Promise.all(
      ids.map(async id => ({
        resolved: await db.values.getResolved(WORKSPACE, id),
        completeness: await db.completeness.listForEntity(WORKSPACE, id),
        candidates: (await db.values.listCandidates(WORKSPACE, [id]))
          .map(({ attribute_id, locale, value, number }) => ({
            attribute_id,
            locale,
            value,
            number
          }))
          .toSorted((a, b) =>
            `${a.attribute_id} ${a.locale}`.localeCompare(`${b.attribute_id} ${b.locale}`)
          )
      }))
    ),
    search: await Promise.all(
      ['artikel', 'oak', 'variant 1'].map(async q =>
        (
          await db.entities.searchEntities(WORKSPACE, {
            entity_type_id: idOf('type', 'product'),
            filter: { match: 'all', conditions: [{ field: 'text', text: q }] },
            limit: 100,
            offset: 0
          })
        ).items.map(item => item.entity.id)
      )
    ),
    facets: await db.entities.countFacets(WORKSPACE, { entity_type_id: idOf('type', 'product') }, [
      'status',
      idOf('attribute', 'select_1'),
      idOf('attribute', 'tags')
    ])
  };
};

it('seeds what the services would have derived', async () => {
  await seedCatalog(db, writer, { records: RECORDS });
  // A product with variants, one of its variants and a product without
  const ids = [productId(10), idOf('variant', 10, 1), productId(7)];
  const seeded = await derived(ids);
  expect(seeded.outdated).toBeGreaterThan(0);

  const all = await db.entities.listEntities(WORKSPACE, {});
  await db.core.transaction(async tx => {
    for (const { id } of all) await rebuildProjection(tx, WORKSPACE, id);
    await refreshAllCompleteness(tx, WORKSPACE);
    // The values are stored as a write would store them
    for (const id of ids) {
      for (const candidate of await tx.values.listCandidates(WORKSPACE, [id])) {
        const wrote = await setValue(
          tx,
          { workspaceId: WORKSPACE },
          {
            entityId: id,
            attributeId: candidate.attribute_id,
            locale: candidate.locale,
            source: candidate.source
          },
          candidate.value,
          { skipUnchanged: true }
        );
        expect(wrote).toBe(false);
      }
    }
  });

  expect(await derived(ids)).toEqual(seeded);
});
