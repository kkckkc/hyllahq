import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runSqliteMigrations } from './migrate';

const dir = join(import.meta.dirname, 'migrations');
const at = '2026-01-01T00:00:00.000Z';

describe('111_asset_locale_protection migration (SQLite)', () => {
  let db: Database.Database;

  beforeEach(() => {
    db = new Database(':memory:');
    db.pragma('foreign_keys = OFF');
    db.exec('CREATE TABLE schema_migrations (version TEXT PRIMARY KEY, applied_at TEXT NOT NULL)');
    const earlier = readdirSync(dir)
      .filter(file => file.endsWith('.sqlite.sql') && file < '111')
      .sort();
    for (const file of earlier) {
      db.exec(readFileSync(join(dir, file), 'utf8'));
      db.prepare('INSERT INTO schema_migrations VALUES (?, ?)').run(
        file.replace('.sqlite.sql', ''),
        at
      );
    }
    db.pragma('foreign_keys = ON');
  });

  afterEach(() => db.close());

  it('preserves existing alt text and files while changing locale deletion to a foreign key error', () => {
    db.exec(`
      INSERT INTO app_user (id, username, display_name, auth_provider, is_active, is_admin, created_at, updated_at)
      VALUES ('editor', 'editor', 'Editor', 'local', 1, 0, '${at}', '${at}');
      INSERT INTO locale (workspace_id, code, label, created_at)
      VALUES ('default', 'en', 'English', '${at}'), ('default', 'fr', 'French', '${at}');
      INSERT INTO entity_type (id, workspace_id, code, label, sort_order, created_at, updated_at)
      VALUES ('type', 'default', 'product', 'Product', 0, '${at}', '${at}');
      INSERT INTO family (id, workspace_id, entity_type_id, code, label, sort_order, created_at, updated_at)
      VALUES ('family', 'default', 'type', 'default', 'Default', 0, '${at}', '${at}');
      INSERT INTO entity (id, workspace_id, entity_type_id, family_id, status, created_at, updated_at)
      VALUES ('entity', 'default', 'type', 'family', 'draft', '${at}', '${at}');
      INSERT INTO asset (id, workspace_id, kind, name, content_type, size, sha256, file_key, created_at, updated_at)
      VALUES
        ('image', 'default', 'image', 'image.jpg', 'image/jpeg', 10, 'image-hash', 'image-key', '${at}', '${at}'),
        ('video', 'default', 'video', 'video.mp4', 'video/mp4', 10, 'video-hash', 'video-key', '${at}', '${at}'),
        ('document', 'default', 'document', 'document.pdf', 'application/pdf', 10, 'pdf-hash', 'pdf-key', '${at}', '${at}');
      INSERT INTO asset_link (workspace_id, id, entity_id, asset_id, role_code, created_at)
      VALUES ('default', 'link', 'entity', 'image', 'gallery', '${at}');
      INSERT INTO asset_link_alt VALUES ('default', 'link', 'en', 'A jacket', 'editor', '${at}');
      INSERT INTO asset_locale_file VALUES
        ('default', 'caption', 'video', 'caption', 'en', 'caption-key', 'text/vtt', 10, 'vtt-hash', 'editor', '${at}'),
        ('default', 'version', 'document', 'version', 'fr', 'version-key', 'application/pdf', 10, 'version-hash', 'editor', '${at}');
    `);
    const altRows = () => db.prepare('SELECT * FROM asset_link_alt').all();
    // The columns of then; later migrations add others
    const fileRows = () =>
      db
        .prepare(
          `SELECT workspace_id, id, asset_id, purpose, locale, file_key, content_type, size, sha256,
             created_by, created_at
           FROM asset_locale_file ORDER BY id`
        )
        .all();
    const before = [altRows(), fileRows()];

    runSqliteMigrations(db);

    expect([altRows(), fileRows()]).toEqual(before);
    expect(db.pragma('foreign_keys', { simple: true })).toBe(1);
    expect(db.pragma('foreign_key_check')).toEqual([]);
    for (const code of ['en', 'fr']) {
      expect(() =>
        db.prepare('DELETE FROM locale WHERE workspace_id = ? AND code = ?').run('default', code)
      ).toThrow(/FOREIGN KEY/);
    }
    expect([altRows(), fileRows()]).toEqual(before);

    db.exec("DELETE FROM app_user WHERE id = 'editor'");
    expect(altRows()).toEqual([expect.objectContaining({ updated_by: null })]);
    expect(fileRows()).toEqual([
      expect.objectContaining({ created_by: null }),
      expect.objectContaining({ created_by: null })
    ]);

    db.exec("DELETE FROM asset_link WHERE id = 'link'");
    db.exec("DELETE FROM asset WHERE id IN ('video', 'document')");
    expect(altRows()).toEqual([]);
    expect(fileRows()).toEqual([]);
    expect(db.prepare("DELETE FROM locale WHERE code IN ('en', 'fr')").run().changes).toBe(2);
    expect(db.pragma('foreign_key_check')).toEqual([]);
  });
});
