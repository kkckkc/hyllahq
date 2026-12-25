import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { expect, it } from 'vitest';

it('gives the groups of types and families the order of the workspace', () => {
  const db = new Database(':memory:');
  try {
    db.exec(`
      CREATE TABLE attribute_group (workspace_id TEXT, id TEXT, label TEXT, sort_order INTEGER);
      CREATE TABLE entity_type_group
        (workspace_id TEXT, entity_type_id TEXT, group_id TEXT, sort_order INTEGER);
      CREATE TABLE family_group
        (workspace_id TEXT, family_id TEXT, group_id TEXT, sort_order INTEGER);
      INSERT INTO attribute_group VALUES
        ('w', 'late', 'Late', 9), ('w', 'b', 'B', 1), ('w', 'a', 'A', 1), ('v', 'b', 'B', 0);
      INSERT INTO entity_type_group VALUES
        ('w', 't1', 'late', 0), ('w', 't1', 'b', 1), ('w', 't1', 'a', 2),
        ('w', 't2', 'late', 5), ('v', 't1', 'b', 3);
      INSERT INTO family_group VALUES ('w', 'f', 'late', 0), ('w', 'f', 'a', 1);
    `);
    db.exec(
      readFileSync(
        join(import.meta.dirname, 'migrations', '129_entity_type_group_order.sqlite.sql'),
        'utf8'
      )
    );
    const rows = (table: string, owner: string) =>
      db
        .prepare(
          `SELECT workspace_id || '/' || ${owner} || '/' || group_id AS link, sort_order
           FROM ${table} ORDER BY workspace_id, ${owner}, sort_order`
        )
        .raw()
        .all();
    expect(rows('entity_type_group', 'entity_type_id')).toEqual([
      ['v/t1/b', 0],
      ['w/t1/a', 0],
      ['w/t1/b', 1],
      ['w/t1/late', 2],
      ['w/t2/late', 0]
    ]);
    expect(rows('family_group', 'family_id')).toEqual([
      ['w/f/a', 0],
      ['w/f/late', 1]
    ]);
  } finally {
    db.close();
  }
});
