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
    .filter(file => file.endsWith('.sqlite.sql') && file < '150')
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

it('has only what was sent under ids sent again', () => {
  db.exec(
    `INSERT INTO app_user (id, username, display_name, auth_provider, is_admin, is_active, created_at, updated_at)
     VALUES ('user', 'user', 'User', 'local', 0, 1, '${at}', '${at}');
     INSERT INTO channel (workspace_id, code, label, created_at)
     VALUES ('default', 'web', 'Web', '${at}');
     INSERT INTO attribute (id, workspace_id, code, label, description, type, config, sort_order, created_at, updated_at)
     VALUES ('a1', 'default', 'stock', 'Stock', '', 'number', '{}', 0, '${at}', '${at}');`
  );
  const add = (id: string, format: string, template: string | null, field: string) => {
    db.prepare(
      `INSERT INTO delivery_target (id, workspace_id, channel_code, name, method, format, locale, config,
         enabled, owner_user_id, reach, created_at, updated_at, validation_rules, output_template, fast_path)
       VALUES (?, 'default', 'web', ?, 'file', ?, '', '{}', 1, 'user', '[]', ?, ?, '[]', ?, ?)`
    ).run(id, id, format, at, at, template, JSON.stringify({ fields: [field], key_fields: [] }));
    db.prepare("INSERT INTO delivery_baseline VALUES (?, 'layout', 1)").run(id);
    for (const key of ['a1', 'title']) {
      db.prepare(
        `INSERT INTO channel_listing (workspace_id, target_id, entity_id, root_id, sent_row, run_id, listed_at, layout)
         VALUES ('default', ?, ?, 'root', ?, 'run', ?, 'layout')`
      ).run(id, key, JSON.stringify({ entity_id: key, level: 0, values: { [key]: 1 } }), at);
    }
  };
  add('csv', 'csv', null, 'title');
  add('json', 'json', null, 'a1');
  add('manual', 'json', '[]', 'a1');
  add('feed', 'google_xml', null, 'a1');
  db.pragma('foreign_keys = ON');

  runSqliteMigrations(db);

  const again = db.prepare(
    'SELECT target_id, entity_id FROM channel_listing WHERE layout IS NULL ORDER BY target_id'
  );
  expect(again.all()).toEqual([
    { target_id: 'csv', entity_id: 'a1' },
    { target_id: 'json', entity_id: 'a1' }
  ]);
  const kept = db.prepare('SELECT target_id FROM delivery_baseline ORDER BY target_id').pluck();
  expect(kept.all()).toEqual(['csv', 'feed', 'manual']);
});
