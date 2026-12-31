import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const dir = join(import.meta.dirname, 'migrations');
const now = '2026-01-01T00:00:00.000Z';

describe('134_rule_status migration (SQLite)', () => {
  let db: Database.Database;

  beforeEach(() => {
    db = new Database(':memory:');
    db.pragma('foreign_keys = OFF');
    db.exec('CREATE TABLE schema_migrations (version TEXT PRIMARY KEY, applied_at TEXT NOT NULL)');
    const earlier = readdirSync(dir)
      .filter(file => file.endsWith('.sqlite.sql') && file < '134')
      .sort();
    for (const file of earlier) {
      db.exec(readFileSync(join(dir, file), 'utf8'));
      db.prepare('INSERT INTO schema_migrations VALUES (?, ?)').run(
        file.replace('.sqlite.sql', ''),
        now
      );
    }
  });

  afterEach(() => db.close());

  it('makes rules that are off paused, and finds who last changed them', () => {
    const rule = db.prepare(
      `INSERT INTO derivation_rule (id, workspace_id, entity_type_id, code, name, enabled,
         definition, created_at, updated_at)
       VALUES (?, 'default', 'type', ?, 'Rule', ?, '{}', ?, ?)`
    );
    rule.run('r1', 'on', 1, now, now);
    rule.run('r2', 'off', 0, now, now);
    const changeSet = db.prepare(
      `INSERT INTO change_set (id, workspace_id, sequence, actor, source, created_at)
       VALUES (?, 'default', ?, ?, 'ui', ?)`
    );
    const event = db.prepare(
      `INSERT INTO audit_event (change_set_id, ordinal, workspace_id, target_kind, target_id, action)
       VALUES (?, 0, 'default', 'rule', 'r1', 'update')`
    );
    for (const [sequence, actor] of [
      [1, 'first'],
      [2, 'second']
    ] as const) {
      changeSet.run(actor, sequence, actor, now);
      event.run(actor);
    }

    // Only this migration: later ones check foreign keys, which the fixtures do not satisfy
    db.exec(readFileSync(join(dir, '134_rule_status.sqlite.sql'), 'utf8'));

    expect(
      db
        .prepare(
          `SELECT code, status, updated_by, draft, last_run_id FROM derivation_rule ORDER BY code`
        )
        .all()
    ).toEqual([
      { code: 'off', status: 'paused', updated_by: null, draft: null, last_run_id: null },
      { code: 'on', status: 'active', updated_by: 'second', draft: null, last_run_id: null }
    ]);
  });
});
