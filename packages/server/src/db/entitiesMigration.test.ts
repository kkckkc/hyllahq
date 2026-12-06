import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';

const run = (db: Database.Database, version: string) =>
  db.exec(readFileSync(join(import.meta.dirname, 'migrations', `${version}.sqlite.sql`), 'utf8'));

describe('005_entities migration (SQLite)', () => {
  it('moves attribute.group_id into the membership table and keeps the attributes', () => {
    const db = new Database(':memory:');
    db.pragma('foreign_keys = ON');
    for (const version of ['001_init', '002_login_protection', '003_jobs', '004_attributes']) {
      run(db, version);
    }
    const at = '2026-01-01T00:00:00.000Z';
    db.prepare(
      `INSERT INTO attribute_group VALUES ('g1', 'default', 'basics', 'Basics', 0, ?, ?)`
    ).run(at, at);
    const insert = db.prepare(
      `INSERT INTO attribute VALUES (?, 'default', ?, ?, '', 'text', '{}', ?, ?, 0, ?, ?)`
    );
    insert.run('a1', 'name', 'Name', 'g1', 0, at, at);
    insert.run('a2', 'note', 'Note', null, 1, at, at);

    run(db, '005_entities');

    expect(db.prepare('SELECT id, code FROM attribute ORDER BY sort_order').all()).toEqual([
      { id: 'a1', code: 'name' },
      { id: 'a2', code: 'note' }
    ]);
    expect(db.prepare('SELECT group_id, attribute_id FROM attribute_group_member').all()).toEqual([
      { group_id: 'g1', attribute_id: 'a1' }
    ]);
    expect(
      db.prepare("SELECT name FROM pragma_table_info('attribute') WHERE name = 'group_id'").all()
    ).toEqual([]);
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    db.close();
  });
});
