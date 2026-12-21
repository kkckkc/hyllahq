import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { expect, it } from 'vitest';

it('turns the family and category of a saved view into lists', () => {
  const db = new Database(':memory:');
  try {
    db.exec(`
      CREATE TABLE saved_view (id TEXT, query TEXT);
      INSERT INTO saved_view VALUES
        ('both', '{"status":"active","family_id":"shoes","category_id":"boots"}'),
        ('family', '{"family_id":"shoes"}'),
        ('none', '{"status":"draft"}'),
        ('lists', '{"family_ids":["a","b"]}');
    `);
    db.exec(
      readFileSync(
        join(import.meta.dirname, 'migrations', '106_multi_select_view_filters.sqlite.sql'),
        'utf8'
      )
    );
    const queries = Object.fromEntries(
      (db.prepare('SELECT id, query FROM saved_view').all() as { id: string; query: string }[]).map(
        row => [row.id, JSON.parse(row.query)]
      )
    );
    expect(queries).toEqual({
      both: { status: 'active', family_ids: ['shoes'], category_ids: ['boots'] },
      family: { family_ids: ['shoes'] },
      none: { status: 'draft' },
      lists: { family_ids: ['a', 'b'] }
    });
  } finally {
    db.close();
  }
});
