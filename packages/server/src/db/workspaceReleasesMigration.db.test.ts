import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const dir = join(import.meta.dirname, 'migrations');
const at = '2026-01-01T00:00:00.000Z';

describe('138_workspace_releases migration (SQLite)', () => {
  let db: Database.Database;

  beforeEach(() => {
    db = new Database(':memory:');
    db.pragma('foreign_keys = OFF');
    db.exec('CREATE TABLE schema_migrations (version TEXT PRIMARY KEY, applied_at TEXT NOT NULL)');
    const earlier = readdirSync(dir)
      .filter(file => file.endsWith('.sqlite.sql') && file < '138')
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

  it('gives each channel release a release of its own with the next number of its workspace', () => {
    const release = db.prepare(
      `INSERT INTO channel_release (id, workspace_id, channel_code, locale, name, created_by,
         created_at, selection, publication, publication_revision, publication_due)
       VALUES (?, ?, 'web', '', ?, 'user', ?, ?, ?, ?, ?)`
    );
    const on = (day: number) => `2026-01-0${day}T00:00:00.000Z`;
    release.run('late', 'default', 'Late', on(3), '{"ids":["one"]}', '{}', 4, on(5));
    release.run('early', 'default', 'Early', on(1), '{"ids":["two"]}', null, 0, null);
    release.run('other', 'other', 'Other', on(2), '{}', null, 0, null);

    // Only this migration: later ones check foreign keys, which the fixtures do not satisfy
    db.exec(readFileSync(join(dir, '138_workspace_releases.sqlite.sql'), 'utf8'));

    expect(
      db
        .prepare(
          `SELECT id, workspace_id, number, name, selection, revision, due
           FROM workspace_release ORDER BY workspace_id, number`
        )
        .all()
    ).toEqual([
      {
        id: 'early',
        workspace_id: 'default',
        number: 1,
        name: 'Early',
        selection: '{"ids":["two"]}',
        revision: 0,
        due: null
      },
      {
        id: 'late',
        workspace_id: 'default',
        number: 2,
        name: 'Late',
        selection: '{"ids":["one"]}',
        revision: 4,
        due: on(5)
      },
      {
        id: 'other',
        workspace_id: 'other',
        number: 1,
        name: 'Other',
        selection: '{}',
        revision: 0,
        due: null
      }
    ]);
    expect(
      db.prepare('SELECT id, workspace_release_id FROM channel_release ORDER BY id').all()
    ).toEqual(['early', 'late', 'other'].map(id => ({ id, workspace_release_id: id })));
  });
});
