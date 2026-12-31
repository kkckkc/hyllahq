import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const dir = join(import.meta.dirname, 'migrations');
const at = (day: number) => `2026-01-0${day}T00:00:00.000Z`;

describe('113_release_records migration (SQLite)', () => {
  let db: Database.Database;

  beforeEach(() => {
    db = new Database(':memory:');
    db.pragma('foreign_keys = OFF');
    db.exec('CREATE TABLE schema_migrations (version TEXT PRIMARY KEY, applied_at TEXT NOT NULL)');
    const earlier = readdirSync(dir)
      .filter(file => file.endsWith('.sqlite.sql') && file < '113')
      .sort();
    for (const file of earlier) {
      db.exec(readFileSync(join(dir, file), 'utf8'));
      db.prepare('INSERT INTO schema_migrations VALUES (?, ?)').run(
        file.replace('.sqlite.sql', ''),
        at(1)
      );
    }
  });

  afterEach(() => db.close());

  it('finds the records of earlier releases, their versions, and what listings were sent with', () => {
    const release = db.prepare(
      `INSERT INTO channel_release (id, workspace_id, channel_code, locale, name, created_by,
         created_at, selection, captured_at, snapshot)
       VALUES (?, 'default', 'web', '', 'Release', 'user', ?, '{}', ?, ?)`
    );
    release.run('early', at(1), at(1), JSON.stringify([{ entity_id: 'one' }]));
    release.run('late', at(3), at(3), JSON.stringify([{ entity_id: 'one' }, { entity_id: 'two' }]));
    release.run('rollback', at(4), at(4), null);
    const changeSet = db.prepare(
      `INSERT INTO change_set (id, workspace_id, sequence, source, created_at)
       VALUES (?, 'default', ?, 'ui', ?)`
    );
    changeSet.run('c1', 1, at(2));
    changeSet.run('c2', 2, at(3));
    changeSet.run('c3', 3, at(4));
    db.exec(`
      INSERT INTO release_delivery_receipt (run_id, release_id, target_id, receipt)
      VALUES ('run', 'late', 'target', '{}');
      INSERT INTO channel_listing (workspace_id, target_id, entity_id, root_id, sent_row, run_id, listed_at)
      VALUES ('default', 'target', 'one', 'one', '{}', 'run', '${at(3)}'),
        ('default', 'target', 'two', 'two', '{}', 'live', '${at(3)}');
    `);

    // Only this migration: later ones check foreign keys, which the fixtures do not satisfy
    db.exec(readFileSync(join(dir, '113_release_records.sqlite.sql'), 'utf8'));

    expect(
      db
        .prepare(
          'SELECT release_id, entity_id, sequence FROM release_record ORDER BY release_id, entity_id'
        )
        .all()
    ).toEqual([
      { release_id: 'early', entity_id: 'one', sequence: null },
      { release_id: 'late', entity_id: 'one', sequence: 2 },
      { release_id: 'late', entity_id: 'two', sequence: 2 }
    ]);
    expect(
      db.prepare('SELECT entity_id, release_id FROM channel_listing ORDER BY entity_id').all()
    ).toEqual([
      { entity_id: 'one', release_id: 'late' },
      { entity_id: 'two', release_id: null }
    ]);
  });
});
