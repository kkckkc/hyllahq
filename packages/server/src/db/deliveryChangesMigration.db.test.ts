import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { runSqliteMigrations } from './migrate';

const dir = join(import.meta.dirname, 'migrations');
const at = '2026-01-01T00:00:00.000Z';
let db: Database.Database;

beforeEach(() => {
  db = new Database(':memory:');
  db.pragma('foreign_keys = OFF');
  db.exec('CREATE TABLE schema_migrations (version TEXT PRIMARY KEY, applied_at TEXT NOT NULL)');
  const earlier = readdirSync(dir)
    .filter(file => file.endsWith('.sqlite.sql') && file < '151')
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

it('keeps targets sent everything, with where they were compared', () => {
  db.exec(
    `INSERT INTO delivery_target (id, workspace_id, channel_code, name, method, format, locale, config,
       enabled, owner_user_id, reach, created_at, updated_at, validation_rules)
     VALUES ('target', 'default', 'web', 'Shop', 'http', 'json', '', '{}', 1, 'user', '[]', '${at}', '${at}', '[]');
     INSERT INTO delivery_baseline VALUES ('target', 'layout', 7);`
  );

  runSqliteMigrations(db);

  expect(db.prepare('SELECT send FROM delivery_target').pluck().all()).toEqual(['everything']);
  expect(db.prepare('SELECT * FROM delivery_baseline').all()).toEqual([
    {
      target_id: 'target',
      layout: 'layout',
      position: 7,
      matched: null,
      unconfirmed: '[]',
      access: null
    }
  ]);
});
