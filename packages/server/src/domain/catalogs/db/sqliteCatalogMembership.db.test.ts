import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { catalogMembers, inCatalogsSql } from './sqliteCatalogMembership';

const MIGRATION = new URL(
  '../../../db/migrations/102_variant_assortment.sqlite.sql',
  import.meta.url
);

let directory: string;
let db: Database.Database;
let other: Database.Database;

const add = (id: string, parent: string | null) =>
  db.prepare("INSERT INTO entity VALUES ('w', ?, ?)").run(id, parent);
const set = (id: string, catalog: string, included: boolean, on = db) =>
  on
    .prepare('INSERT OR REPLACE INTO catalog_entity VALUES (?, ?, ?, ?)')
    .run('w', id, catalog, Number(included));

const members = (...catalogs: string[]) =>
  (JSON.parse(catalogMembers(db, 'w', catalogs)) as string[]).sort();
const checked = (...catalogs: string[]) =>
  db
    .prepare(`SELECT e.id FROM entity e WHERE ${inCatalogsSql('e.workspace_id', 'e.id')}`)
    .pluck()
    .all(JSON.stringify(catalogs))
    .sort();
const viewed = (...catalogs: string[]) =>
  db
    .prepare(
      `SELECT DISTINCT entity_id FROM effective_catalog_entity
       WHERE workspace_id = 'w' AND catalog_code IN (SELECT value FROM json_each(?))`
    )
    .pluck()
    .all(JSON.stringify(catalogs))
    .sort();

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'hyllahq-membership-'));
  const path = join(directory, 'test.db');
  db = new Database(path);
  // The view as it is migrated, over just the columns it reads
  const view = (await readFile(MIGRATION, 'utf8')).replace(/^ALTER TABLE.*$/m, '');
  db.exec(`CREATE TABLE entity (workspace_id TEXT, id TEXT PRIMARY KEY, parent_id TEXT);
    CREATE INDEX entity_parent ON entity (workspace_id, parent_id);
    CREATE TABLE catalog_entity (workspace_id TEXT, entity_id TEXT, catalog_code TEXT,
      included BOOLEAN, PRIMARY KEY (workspace_id, entity_id, catalog_code));
    ${view}`);
  other = new Database(path);
});

afterEach(async () => {
  other.close();
  db.close();
  await rm(directory, { recursive: true, force: true });
});

describe('catalog membership', () => {
  it('gives what the view gives, for any mix of settings in a tree', () => {
    // Two roots with three variants of three each, and every pattern of settings a seed gives
    let seed = 7;
    const next = (below: number) => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return Math.floor((seed / 2147483648) * below);
    };
    const ids: string[] = [];
    for (const root of ['a', 'b']) {
      add(root, null);
      ids.push(root);
      for (const variant of [1, 2, 3]) {
        add(`${root}${variant}`, root);
        ids.push(`${root}${variant}`);
        for (const size of [1, 2, 3]) {
          add(`${root}${variant}${size}`, `${root}${variant}`);
          ids.push(`${root}${variant}${size}`);
        }
      }
    }
    for (let round = 0; round < 100; round++) {
      // One commit for each round; the sets are read outside it, as they are for a search
      db.transaction(() => {
        db.exec('DELETE FROM catalog_entity');
        for (const id of ids) {
          for (const catalog of ['x', 'y']) {
            const kind = next(5);
            if (kind < 2) set(id, catalog, kind === 0);
          }
        }
      })();
      for (const catalogs of [['x'], ['y'], ['x', 'y'], []]) {
        const expected = viewed(...catalogs);
        expect(members(...catalogs)).toEqual(expected);
        expect(checked(...catalogs)).toEqual(expected);
      }
    }
  });

  it('follows the writes of this and other connections', () => {
    add('a', null);
    expect(members('x')).toEqual([]);
    set('a', 'x', true);
    expect(members('x')).toEqual(['a']);
    set('a', 'x', false, other);
    expect(members('x')).toEqual([]);
  });

  it('does not keep what a transaction rolled back', () => {
    add('a', null);
    db.exec('BEGIN');
    set('a', 'x', true);
    expect(members('x')).toEqual(['a']);
    db.exec('ROLLBACK');
    expect(members('x')).toEqual([]);
  });
});
