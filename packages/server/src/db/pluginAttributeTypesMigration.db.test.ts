import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runSqliteMigrations } from './migrate';

const dir = join(import.meta.dirname, 'migrations');
const at = '2026-01-01T00:00:00.000Z';

describe('050_plugin_attribute_types migration (SQLite)', () => {
  let db: Database.Database;

  beforeEach(() => {
    db = new Database(':memory:');
    db.pragma('foreign_keys = ON');
    db.exec('CREATE TABLE schema_migrations (version TEXT PRIMARY KEY, applied_at TEXT NOT NULL)');
    const earlier = readdirSync(dir)
      .filter(file => file.endsWith('.sqlite.sql') && file < '050')
      .sort();
    // Some rebuild tables that others refer to
    db.pragma('foreign_keys = OFF');
    for (const file of earlier) {
      db.exec(readFileSync(join(dir, file), 'utf8'));
      db.prepare('INSERT INTO schema_migrations VALUES (?, ?)').run(
        file.replace('.sqlite.sql', ''),
        at
      );
    }
    db.pragma('foreign_keys = ON');
    db.prepare(`INSERT INTO attribute (id, workspace_id, code, label, description, type, config,
      sort_order, created_at, updated_at, scope_kind, scope_id, key_attribute, sources)
      VALUES ('a', 'default', 'name', 'Name', '', 'text', '{}', 3, ?, ?, 'plugin', 'dpp', 1,
      '["ui"]')`).run(at, at);
  });

  afterEach(() => db.close());

  it('keeps the attributes and accepts plugin types', () => {
    const before = db.prepare<[], object>('SELECT * FROM attribute').all();

    runSqliteMigrations(db);

    expect(db.prepare('SELECT * FROM attribute').all()).toEqual(
      // Added by a later migration
      before.map(row => ({ ...row, labels: '{}' }))
    );
    db.prepare("UPDATE attribute SET type = 'dpp.gtin' WHERE id = 'a'").run();
    expect(db.pragma('foreign_key_check')).toEqual([]);
    expect(db.pragma('foreign_keys', { simple: true })).toBe(1);
  });
});
