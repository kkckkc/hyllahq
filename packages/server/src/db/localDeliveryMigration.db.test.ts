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
    .filter(file => file.endsWith('.sqlite.sql') && file < '149')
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

it('keeps targets as they are, with their runs', () => {
  const target = {
    id: 't1',
    workspace_id: 'default',
    channel_code: 'web',
    name: 'Shop',
    method: 'sftp',
    format: 'csv',
    locale: 'en',
    config: '{"host":"example.com"}',
    secret_encrypted: 'encrypted',
    enabled: 0,
    owner_user_id: 'user',
    reach: '[]',
    created_at: at,
    updated_at: '2026-01-02T00:00:00.000Z',
    validation_rules: '[1]',
    output_template: '[2]',
    gdsn: '{"a":3}',
    amazon: '{"a":4}',
    fast_path: '{"a":5}',
    merchant: '{"a":6}',
    follows: 'releases',
    renamed_fields: '{"old":"new"}'
  };
  const before = db.prepare('PRAGMA table_info(delivery_target)').all() as { name: string }[];
  // Every column is given a value, so that none can be left out of the copy unseen
  expect(before.map(column => column.name).sort()).toEqual(Object.keys(target).sort());
  const names = Object.keys(target);
  db.exec(
    `INSERT INTO app_user (id, username, display_name, auth_provider, is_admin, is_active, created_at, updated_at)
     VALUES ('user', 'user', 'User', 'local', 0, 1, '${at}', '${at}');
     INSERT INTO channel (workspace_id, code, label, created_at)
     VALUES ('default', 'web', 'Web', '${at}');`
  );
  db.prepare(
    `INSERT INTO delivery_target (${names.join(', ')}) VALUES (${names.map(one => `@${one}`).join(', ')})`
  ).run(target);
  db.prepare(
    `INSERT INTO delivery_run (id, target_id, trigger_kind, status, created_at)
     VALUES ('r1', 't1', 'manual', 'succeeded', ?)`
  ).run(at);
  db.pragma('foreign_keys = ON');

  runSqliteMigrations(db);

  expect(db.prepare('SELECT * FROM delivery_target').all()).toEqual([
    // Added by later migrations
    { ...target, send: 'everything', assets: 'none', assets_folder: 'assets' }
  ]);
  expect(db.prepare('SELECT id, target_id, written_path FROM delivery_run').all()).toEqual([
    { id: 'r1', target_id: 't1', written_path: null }
  ]);
  db.prepare("UPDATE delivery_target SET method = 'local'").run();
  db.prepare('DELETE FROM delivery_target').run();
  expect(db.prepare('SELECT id FROM delivery_run').all()).toEqual([]);
});
