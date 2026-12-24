import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runSqliteMigrations } from './migrate';

const dir = join(import.meta.dirname, 'migrations');
const at = '2026-01-01T00:00:00.000Z';

describe('124_asset_locale_file_name migration (SQLite)', () => {
  let db: Database.Database;

  beforeEach(() => {
    db = new Database(':memory:');
    db.pragma('foreign_keys = OFF');
    db.exec('CREATE TABLE schema_migrations (version TEXT PRIMARY KEY, applied_at TEXT NOT NULL)');
    const earlier = readdirSync(dir)
      .filter(file => file.endsWith('.sqlite.sql') && file < '124')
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

  it('names existing files as they were downloaded', () => {
    db.exec(`
      INSERT INTO locale (workspace_id, code, label, created_at)
      VALUES ('default', 'fr', 'French', '${at}');
      INSERT INTO asset (id, workspace_id, kind, name, content_type, size, sha256, file_key, created_at, updated_at)
      VALUES
        ('video', 'default', 'video', 'video.mp4', 'video/mp4', 10, 'video-hash', 'video-key', '${at}', '${at}'),
        ('document', 'default', 'document', 'manual.pdf', 'application/pdf', 10, 'pdf-hash', 'pdf-key', '${at}', '${at}');
      INSERT INTO asset_locale_file (workspace_id, id, asset_id, purpose, locale, file_key, content_type, size, sha256, created_at)
      VALUES
        ('default', 'caption', 'video', 'caption', 'fr', 'caption-key', 'text/vtt', 10, 'vtt-hash', '${at}'),
        ('default', 'version', 'document', 'version', 'fr', 'version-key', 'application/pdf', 10, 'version-hash', '${at}');
    `);

    runSqliteMigrations(db);

    expect(db.prepare('SELECT id, name FROM asset_locale_file ORDER BY id').all()).toEqual([
      { id: 'caption', name: 'video.mp4.fr.vtt' },
      { id: 'version', name: 'manual.pdf.fr.pdf' }
    ]);
  });
});
