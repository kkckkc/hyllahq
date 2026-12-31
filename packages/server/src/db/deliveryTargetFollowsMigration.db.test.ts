import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const dir = join(import.meta.dirname, 'migrations');
const at = '2026-01-01T00:00:00.000Z';

describe('135_delivery_target_follows migration (SQLite)', () => {
  let db: Database.Database;

  const target = (id: string, { format = 'json', recurring = false, fastPath = false } = {}) =>
    db
      .prepare(
        `INSERT INTO delivery_target (id, workspace_id, channel_code, name, method, format, locale,
           config, enabled, recurrence, fast_path, owner_user_id, created_at, updated_at,
           validation_rules)
         VALUES (?, 'default', 'web', ?, 'file', ?, '', '{}', 1, ?, ?, 'user', ?, ?, '[]')`
      )
      .run(id, id, format, recurring ? '{"type":"daily"}' : null, fastPath ? '{}' : null, at, at);

  const run = (targetId: string, release: string | null, { delist = 0, fastPath = 0 } = {}) =>
    db
      .prepare(
        `INSERT INTO delivery_run (id, target_id, release_id, trigger_kind, status, delist,
           fast_path, created_at)
         VALUES (?, ?, ?, 'manual', 'succeeded', ?, ?, ?)`
      )
      .run(crypto.randomUUID(), targetId, release, delist, fastPath, at);

  const listing = (targetId: string, release: string | null, sequence: number | null) =>
    db
      .prepare(
        `INSERT INTO channel_listing (workspace_id, target_id, entity_id, root_id, sent_row, run_id,
           listed_at, release_id, history_sequence)
         VALUES ('default', ?, 'one', 'one', '{}', 'gone', ?, ?, ?)`
      )
      .run(targetId, at, release, sequence);

  const planned = (id: string, state: string, targets: string[]) =>
    db
      .prepare(
        `INSERT INTO channel_release (id, workspace_id, channel_code, locale, name, created_by,
           created_at, selection, publication)
         VALUES (?, 'default', 'web', '', 'Release', 'user', ?, '{}', ?)`
      )
      .run(id, at, JSON.stringify({ state, options: { targets } }));

  beforeEach(() => {
    db = new Database(':memory:');
    db.pragma('foreign_keys = OFF');
    db.exec('CREATE TABLE schema_migrations (version TEXT PRIMARY KEY, applied_at TEXT NOT NULL)');
    const earlier = readdirSync(dir)
      .filter(file => file.endsWith('.sqlite.sql') && file < '135')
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

  it('sets targets to the only one they have had, and leaves the others to be chosen', () => {
    target('amazon', { format: 'amazon_listings' });
    target('scheduled', { recurring: true });
    target('sent by hand');
    run('sent by hand', null);
    target('sent long ago');
    listing('sent long ago', null, null);
    target('released');
    run('released', 'r1');
    run('released', null, { delist: 1 });
    target('holds a release');
    listing('holds a release', 'r1', null);
    // An update of the fast path cleared the release of what it holds
    target('released with stock', { fastPath: true });
    run('released with stock', 'r1');
    run('released with stock', null, { fastPath: 1 });
    listing('released with stock', null, null);
    target('planned');
    target('repeated');
    target('cancelled');
    target('both', { recurring: true });
    run('both', 'r1');
    target('scheduled and planned', { recurring: true });
    target('live since', { fastPath: true });
    listing('live since', null, 7);
    run('live since', 'r1');
    target('unused');
    planned('r1', 'scheduled', ['planned', 'scheduled and planned']);
    planned('r2', 'cancelled', ['cancelled']);
    db.exec(`
      INSERT INTO channel_release (id, workspace_id, channel_code, locale, name, created_by,
        created_at, selection)
      VALUES ('snapshot', 'default', 'web', '', 'Snapshot', 'user', '${at}', '{}');
      INSERT INTO recurring_definition (id, workspace_id, channel_code, name, locale, selection,
        targets, run_unchanged, owner_id, created_at, updated_at)
      VALUES ('d', 'default', 'web', 'Weekly', '', '{}', '["repeated"]', 0, 'user', '${at}', '${at}');
    `);

    // Only this migration: later ones check foreign keys, which the fixtures do not satisfy
    db.exec(readFileSync(join(dir, '135_delivery_target_follows.sqlite.sql'), 'utf8'));

    const rows = db.prepare('SELECT id, follows FROM delivery_target').all() as {
      id: string;
      follows: string | null;
    }[];
    expect(Object.fromEntries(rows.map(row => [row.id, row.follows]))).toEqual({
      amazon: 'live',
      scheduled: 'live',
      'sent by hand': 'live',
      'sent long ago': 'live',
      released: 'releases',
      'holds a release': 'releases',
      'released with stock': 'releases',
      planned: 'releases',
      repeated: 'releases',
      cancelled: null,
      both: null,
      'scheduled and planned': null,
      'live since': null,
      unused: null
    });
  });
});
