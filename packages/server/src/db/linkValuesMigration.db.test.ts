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
    .filter(file => file.endsWith('.sqlite.sql') && file < '153')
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

it('has only targets that were sent links as ids sent those records again', () => {
  db.exec(
    `INSERT INTO app_user (id, username, display_name, auth_provider, is_admin, is_active, created_at, updated_at)
     VALUES ('user', 'user', 'User', 'local', 0, 1, '${at}', '${at}');
     INSERT INTO channel (workspace_id, code, label, created_at)
     VALUES ('default', 'web', 'Web', '${at}');
     INSERT INTO attribute (id, workspace_id, code, label, description, type, config, sort_order, created_at, updated_at)
     VALUES ('a1', 'default', 'part', 'Part', '', 'entity_reference', '{"multiple":false}', 0, '${at}', '${at}'),
       ('a2', 'default', 'image', 'Image', '', 'asset_reference', '{}', 0, '${at}', '${at}'),
       ('a3', 'default', 'name', 'Name', '', 'text', '{}', 0, '${at}', '${at}');
     INSERT INTO channel_attribute_mapping (workspace_id, channel_code, attribute_id, target_field)
     VALUES ('default', 'web', 'a2', 'photo');`
  );
  const add = (id: string, format: string, send: string, fast: string | null, keys: string[]) => {
    db.prepare(
      `INSERT INTO delivery_target (id, workspace_id, channel_code, name, method, format, locale, config,
         enabled, owner_user_id, reach, created_at, updated_at, validation_rules, fast_path, send)
       VALUES (?, 'default', 'web', ?, 'http', ?, '', '{}', 1, 'user', '[]', ?, ?, '[]', ?, ?)`
    ).run(id, id, format, at, at, fast && JSON.stringify({ fields: [fast], key_fields: [] }), send);
    db.prepare(
      "INSERT INTO delivery_baseline (target_id, layout, position) VALUES (?, 'layout', 1)"
    ).run(id);
    for (const key of keys) {
      db.prepare(
        `INSERT INTO channel_listing (workspace_id, target_id, entity_id, root_id, sent_row, run_id, listed_at, layout)
         VALUES ('default', ?, ?, 'root', ?, 'run', ?, 'layout')`
      ).run(id, key, JSON.stringify({ entity_id: key, level: 0, values: { [key]: '1' } }), at);
    }
  };
  add('changes', 'json', 'changes', null, ['a1', 'a3']);
  add('fast', 'csv', 'everything', 'photo', ['photo', 'a3']);
  add('feed', 'google_xml', 'everything', null, ['a1']);
  add('plain', 'json', 'changes', null, ['a3']);
  add('stock', 'json', 'everything', 'a3', ['a1']);
  db.pragma('foreign_keys = ON');

  runSqliteMigrations(db);

  const again = db.prepare(
    "SELECT target_id || ' ' || entity_id FROM channel_listing WHERE layout IS NULL ORDER BY 1"
  );
  expect(again.pluck().all()).toEqual(['changes a1', 'fast photo', 'stock a1']);
  const kept = db.prepare('SELECT target_id FROM delivery_baseline ORDER BY target_id').pluck();
  expect(kept.all()).toEqual(['feed', 'plain', 'stock']);
});
