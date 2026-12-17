import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runSqliteMigrations } from './migrate';

const dir = join(import.meta.dirname, 'migrations');
const at = '2026-01-01T00:00:00.000Z';

describe('048_channel_catalog_fk migration (SQLite)', () => {
  let db: Database.Database;

  beforeEach(() => {
    db = new Database(':memory:');
    db.pragma('foreign_keys = OFF');
    db.exec('CREATE TABLE schema_migrations (version TEXT PRIMARY KEY, applied_at TEXT NOT NULL)');
    const earlier = readdirSync(dir)
      .filter(file => file.endsWith('.sqlite.sql') && file < '048')
      .sort();
    for (const file of earlier) {
      db.exec(readFileSync(join(dir, file), 'utf8'));
      db.prepare('INSERT INTO schema_migrations VALUES (?, ?)').run(
        file.replace('.sqlite.sql', ''),
        at
      );
    }
    db.pragma('foreign_keys = ON');
  });

  afterEach(() => db.close());

  const insertChannel = (code: string, catalog: string | null) =>
    db
      .prepare(`
      INSERT INTO channel (workspace_id, code, label, created_at, syndication_level, catalog_code)
      VALUES ('default', ?, ?, ?, 1, ?)
    `)
      .run(code, code, at, catalog);

  it('keeps catalog assignments, channel settings and dependent rows', () => {
    db.prepare('INSERT INTO catalog VALUES (?, ?, ?, ?)').run('default', 'shop', 'Shop', at);
    insertChannel('web', 'shop');
    insertChannel('print', null);
    db.prepare(`
      INSERT INTO locale (workspace_id, code, label, created_at) VALUES ('default', 'en', 'English', ?)
    `).run(at);
    db.exec("INSERT INTO channel_locale VALUES ('default', 'web', 'en')");
    db.exec("INSERT INTO channel_currency VALUES ('default', 'web', 'GBP')");
    db.prepare(`
      INSERT INTO category_tree (workspace_id, code, label, kind, catalog_code, created_at)
      VALUES ('default', 'shop', 'Shop', 'channel', 'shop', ?)
    `).run(at);
    db.exec("INSERT INTO channel_category_tree VALUES ('default', 'web', 'shop', 'navigation')");

    const rows = (table: string) =>
      db
        .prepare(
          `SELECT ${table === 'channel' ? 'workspace_id, code, label, created_at, syndication_level, catalog_code' : '*'} FROM ${table}`
        )
        .all();
    const tables = ['channel', 'channel_locale', 'channel_currency', 'channel_category_tree'];
    const before = tables.map(rows);

    runSqliteMigrations(db);

    expect(tables.map(rows)).toEqual(before);
    expect(db.prepare('SELECT content_generation FROM channel').all()).toEqual([
      { content_generation: null },
      { content_generation: null }
    ]);
    expect(db.pragma('foreign_key_check')).toEqual([]);
    expect(db.pragma('foreign_keys', { simple: true })).toBe(1);
    expect(() => db.exec("UPDATE channel SET catalog_code = 'missing' WHERE code = 'web'")).toThrow(
      /FOREIGN KEY/
    );
  });

  it('identifies dangling assignments and rolls back the migration', () => {
    const { lastInsertRowid } = insertChannel('web', 'missing');

    expect(() => runSqliteMigrations(db)).toThrow(
      `broken foreign key in channel rowid ${lastInsertRowid} referencing catalog`
    );
    expect(db.prepare('SELECT code, catalog_code FROM channel').all()).toEqual([
      { code: 'web', catalog_code: 'missing' }
    ]);
    expect(
      db.prepare("SELECT version FROM schema_migrations WHERE version LIKE '048%'").get()
    ).toBeUndefined();
    expect(db.pragma('foreign_keys', { simple: true })).toBe(1);
  });
});
