import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { expect, it } from 'vitest';

it('recovers the original received family and parent, leaving unknown origins locally owned', () => {
  const db = new Database(':memory:');
  try {
    db.exec(`
      CREATE TABLE received_record (workspace_id TEXT, source_workspace_id TEXT, source_id TEXT,
        entity_id TEXT, detached INTEGER);
      CREATE TABLE entity_change (workspace_id TEXT, entity_id TEXT, change_set_id TEXT,
        kind TEXT, target_key TEXT, old_value TEXT, new_value TEXT);
      CREATE TABLE change_set (id TEXT, source TEXT, job TEXT, message TEXT);
      INSERT INTO received_record VALUES
        ('shop', 'hq', 'root', 'local-root', 0),
        ('shop', 'hq', 'variant', 'local-variant', 0),
        ('shop', 'hq', 'merged', 'own-record', 0),
        ('shop', 'hq', 'detached', 'local-root', 1);
      INSERT INTO change_set VALUES
        ('create-root', 'upstream:hq', 'j', 'Received from HQ'),
        ('create-variant', 'upstream:hq', 'j', 'Received from HQ'),
        ('edit', 'ui', NULL, NULL),
        ('own', 'ui', NULL, NULL);
      INSERT INTO entity_change VALUES
        ('shop', 'local-root', 'create-root', 'field', 'family_id', NULL, '"original"'),
        ('shop', 'local-variant', 'create-variant', 'field', 'family_id', NULL, '"original"'),
        ('shop', 'local-variant', 'create-variant', 'field', 'parent_id', NULL, '"local-root"'),
        ('shop', 'local-root', 'edit', 'field', 'family_id', '"original"', '"local"'),
        ('shop', 'local-variant', 'edit', 'field', 'parent_id', '"local-root"', '"other-root"'),
        ('shop', 'own-record', 'own', 'field', 'family_id', NULL, '"local"');
    `);
    db.exec(
      readFileSync(
        join(import.meta.dirname, 'migrations', '100_received_structure.sqlite.sql'),
        'utf8'
      )
    );
    expect(
      db
        .prepare(
          'SELECT source_id, received_family_id, received_parent_id FROM received_record ORDER BY source_id'
        )
        .all()
    ).toEqual([
      { source_id: 'detached', received_family_id: null, received_parent_id: null },
      { source_id: 'merged', received_family_id: null, received_parent_id: null },
      { source_id: 'root', received_family_id: 'original', received_parent_id: null },
      { source_id: 'variant', received_family_id: 'original', received_parent_id: 'local-root' }
    ]);
  } finally {
    db.close();
  }
});
