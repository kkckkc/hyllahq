import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const dir = join(import.meta.dirname, 'migrations');
const at = '2026-01-01T00:00:00.000Z';

describe('147_target_live_settings migration (SQLite)', () => {
  let db: Database.Database;

  const target = (id: string, enabled = 1) =>
    db
      .prepare(
        `INSERT INTO delivery_target (id, workspace_id, channel_code, name, method, format, locale,
           config, enabled, owner_user_id, created_at, updated_at, validation_rules, follows)
         VALUES (?, 'default', 'web', ?, 'file', 'json', '', '{}', ?, 'user', ?, ?, '[]', 'live')`
      )
      .run(id, `Target ${id}`, enabled, at, at);

  const live = (id: string, targets: string[], enabled = 1) => {
    db.prepare(
      `INSERT INTO live_delivery (id, workspace_id, name, selection, when_unmatched, run_unchanged,
         owner_id, created_at, updated_at)
       VALUES (?, 'default', 'Feeds', '{"entity_type_id":"type"}', 'keep', 1, 'anna', ?, ?)`
    ).run(id, at, at);
    db.prepare(
      `INSERT INTO job_schedule (id, name, job_type, payload, priority, max_attempts, recurrence,
         enabled, next_occurrence_at, created_at, updated_at)
       VALUES (?, ?, 'live-delivery.run', ?, 0, 3, '{"type":"daily"}', ?, ?, ?, ?)`
    ).run(
      `schedule-${id}`,
      `live-delivery:${id}`,
      JSON.stringify({ live_delivery_id: id }),
      enabled,
      at,
      at,
      at
    );
    for (const one of targets) {
      db.prepare('INSERT INTO live_delivery_target VALUES (?, ?)').run(one, id);
    }
  };

  beforeEach(() => {
    db = new Database(':memory:');
    db.pragma('foreign_keys = OFF');
    db.exec('CREATE TABLE schema_migrations (version TEXT PRIMARY KEY, applied_at TEXT NOT NULL)');
    const earlier = readdirSync(dir)
      .filter(file => file.endsWith('.sqlite.sql') && file < '147')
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

  it('gives every target settings and a schedule of its own, as they were', () => {
    for (const id of ['a', 'b', 'c']) target(id);
    target('off', 0);
    live('several', ['a', 'b', 'off']);
    live('stopped', ['c'], 0);
    live('empty', []);
    // Only this migration: later ones check foreign keys, which the fixtures do not satisfy
    db.exec(readFileSync(join(dir, '147_target_live_settings.sqlite.sql'), 'utf8'));

    const kept = db
      .prepare(
        `SELECT m.target_id, d.id, d.name, d.selection, d.when_unmatched, d.run_unchanged, d.owner_id,
           s.payload, s.recurrence, s.enabled, s.next_occurrence_at
         FROM live_delivery_target m JOIN live_delivery d ON d.id = m.live_delivery_id
         JOIN job_schedule s ON s.name = 'live-delivery:' || d.id ORDER BY m.target_id`
      )
      .all();
    const expected = (target_id: string, id: string, enabled: number) => ({
      target_id,
      id,
      name: `Target ${target_id}`,
      selection: '{"entity_type_id":"type"}',
      when_unmatched: 'keep',
      run_unchanged: 1,
      owner_id: 'anna',
      payload: JSON.stringify({ live_delivery_id: id }),
      recurrence: '{"type":"daily"}',
      enabled,
      next_occurrence_at: at
    });
    expect(kept).toEqual([
      expected('a', 'several', 1),
      expected('b', 'b', 1),
      expected('c', 'stopped', 0),
      expected('off', 'off', 0)
    ]);
    const count = (table: string) =>
      (db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;
    expect([count('live_delivery'), count('job_schedule')]).toEqual([4, 4]);
  });
});
