import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { runSqliteMigrations } from './migrate';

const dir = join(import.meta.dirname, 'migrations');

describe('017_channel_category_trees migration (SQLite)', () => {
  it('turns a tree channel into a link and keeps the categories', () => {
    const db = new Database(':memory:');
    db.pragma('foreign_keys = ON');
    db.exec('CREATE TABLE schema_migrations (version TEXT PRIMARY KEY, applied_at TEXT NOT NULL)');
    const earlier = readdirSync(dir)
      .filter(file => file.endsWith('.sqlite.sql') && file < '017')
      .sort();
    for (const file of earlier) {
      db.exec(readFileSync(join(dir, file), 'utf8'));
      db.prepare('INSERT INTO schema_migrations VALUES (?, ?)').run(
        file.replace('.sqlite.sql', ''),
        'now'
      );
    }

    const at = '2026-01-01T00:00:00.000Z';
    db.prepare(
      `INSERT INTO channel (workspace_id, code, label, created_at) VALUES (?, ?, ?, ?)`
    ).run('default', 'web', 'Web', at);
    const tree = db.prepare(
      `INSERT INTO category_tree (workspace_id, code, label, kind, channel_code, created_at)
       VALUES ('default', ?, ?, ?, ?, ?)`
    );
    tree.run('master', 'Master', 'master', null, at);
    tree.run('shop', 'Shop', 'channel', 'web', at);
    tree.run('google', 'Google', 'channel', null, at);
    db.prepare(
      `INSERT INTO category (workspace_id, id, tree_code, parent_id, code, label, created_at)
       VALUES ('default', 'c1', 'shop', NULL, 'home', 'Home', ?)`
    ).run(at);

    runSqliteMigrations(db);

    expect(db.prepare('SELECT * FROM channel_category_tree').all()).toEqual([
      {
        workspace_id: 'default',
        channel_code: 'web',
        tree_code: 'shop',
        role: 'navigation'
      }
    ]);
    expect(
      db.prepare('SELECT code, kind, catalog_code FROM category_tree ORDER BY code').all()
    ).toEqual([
      { code: 'google', kind: 'channel', catalog_code: null },
      { code: 'master', kind: 'master', catalog_code: null },
      { code: 'shop', kind: 'channel', catalog_code: null }
    ]);
    expect(db.prepare('SELECT id, tree_code FROM category').all()).toEqual([
      { id: 'c1', tree_code: 'shop' }
    ]);
    expect(
      db
        .prepare("SELECT name FROM pragma_table_info('category_tree') WHERE name = 'channel_code'")
        .all()
    ).toEqual([]);
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    // Foreign keys are enforced again, and the master index survived the rebuild
    expect(db.pragma('foreign_keys', { simple: true })).toBe(1);
    expect(() =>
      db
        .prepare(
          `INSERT INTO category_tree (workspace_id, code, label, kind, created_at)
           VALUES ('default', 'master2', 'Second', 'master', ?)`
        )
        .run(at)
    ).toThrow(/UNIQUE/);
    db.close();
  });
});
