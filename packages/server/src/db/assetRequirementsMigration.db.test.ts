import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runSqliteMigrations } from './migrate';

const dir = join(import.meta.dirname, 'migrations');
const at = '2026-01-01T00:00:00.000Z';

describe('129_asset_requirements migration (SQLite)', () => {
  let db: Database.Database;

  beforeEach(() => {
    db = new Database(':memory:');
    db.pragma('foreign_keys = OFF');
    db.exec('CREATE TABLE schema_migrations (version TEXT PRIMARY KEY, applied_at TEXT NOT NULL)');
    const earlier = readdirSync(dir)
      .filter(file => file.endsWith('.sqlite.sql') && file < '129')
      .sort();
    for (const file of earlier) {
      db.exec(readFileSync(join(dir, file), 'utf8'));
      db.prepare('INSERT INTO schema_migrations VALUES (?, ?)').run(
        file.replace('.sqlite.sql', ''),
        at
      );
    }
  });

  afterEach(() => db.close());

  it('keeps required documents as one blocking document each', () => {
    db.prepare(
      "INSERT INTO channel (workspace_id, code, label, created_at) VALUES ('default', 'web', 'Web', ?)"
    ).run(at);
    db.exec(`
      INSERT INTO document_requirement (workspace_id, owner_kind, owner_id, channel, role_code)
      VALUES ('default', 'entity_type', 't', 'web', 'certificate'),
        ('default', 'family', 'f', 'web', 'size_chart')
    `);
    db.pragma('foreign_keys = ON');

    runSqliteMigrations(db);

    const row = { workspace_id: 'default', channel: 'web', kind: 'document' };
    expect(db.prepare('SELECT * FROM asset_requirement ORDER BY owner_kind').all()).toEqual([
      {
        ...row,
        owner_kind: 'entity_type',
        owner_id: 't',
        role_code: 'certificate',
        min_count: 1,
        blocking: 1
      },
      {
        ...row,
        owner_kind: 'family',
        owner_id: 'f',
        role_code: 'size_chart',
        min_count: 1,
        blocking: 1
      }
    ]);
    expect(db.pragma('foreign_key_check')).toEqual([]);
    db.exec("DELETE FROM channel WHERE code = 'web'");
    expect(db.prepare('SELECT * FROM asset_requirement').all()).toEqual([]);
  });
});
