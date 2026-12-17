import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runSqliteMigrations } from './migrate';

const dir = join(import.meta.dirname, 'migrations');
const at = '2026-01-01T00:00:00.000Z';

describe('082_agent_feeds migration (SQLite)', () => {
  let db: Database.Database;

  beforeEach(() => {
    db = new Database(':memory:');
    db.pragma('foreign_keys = OFF');
    db.exec('CREATE TABLE schema_migrations (version TEXT PRIMARY KEY, applied_at TEXT NOT NULL)');
    const earlier = readdirSync(dir)
      .filter(file => file.endsWith('.sqlite.sql') && file < '082')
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

  it('keeps delivery targets and their runs, and takes an OpenAI feed', () => {
    db.prepare(
      "INSERT INTO channel (workspace_id, code, label, created_at) VALUES ('default', 'web', 'Web', ?)"
    ).run(at);
    db.prepare(`
      INSERT INTO app_user (id, username, display_name, auth_provider, is_active, is_admin,
        created_at, updated_at)
      VALUES ('u', 'u', 'U', 'local', 1, 0, ?, ?)
    `).run(at, at);
    db.prepare(`
      INSERT INTO delivery_target (id, workspace_id, channel_code, name, method, format, locale,
        config, enabled, owner_user_id, created_at, updated_at)
      VALUES ('t', 'default', 'web', 'Shop', 'file', 'json', '', '{}', 1, 'u', ?, ?)
    `).run(at, at);
    db.prepare(`
      INSERT INTO delivery_run (id, target_id, trigger_kind, status, created_at)
      VALUES ('r', 't', 'manual', 'succeeded', ?)
    `).run(at);
    db.pragma('foreign_keys = ON');

    runSqliteMigrations(db);

    expect(db.prepare('SELECT id, target_id FROM delivery_run').all()).toEqual([
      { id: 'r', target_id: 't' }
    ]);
    db.exec("UPDATE delivery_target SET format = 'openai_jsonl' WHERE id = 't'");
    expect(db.pragma('foreign_key_check')).toEqual([]);
    expect(db.pragma('foreign_keys', { simple: true })).toBe(1);
    db.exec("DELETE FROM delivery_target WHERE id = 't'");
    expect(db.prepare('SELECT id FROM delivery_run').all()).toEqual([]);
  });
});
