import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { expect, it } from 'vitest';
import { migrationTables, runSqliteMigrations } from './migrate';

const retiredTables = [
  'lot',
  'lot_identifier',
  'lot_kind_group',
  'lot_value',
  'passport_registration',
  'passport_registry',
  'passport_registry_submission'
];

it('includes retired tracking tables when resetting an older PostgreSQL database', () => {
  expect(migrationTables('postgres')).toEqual(expect.arrayContaining(retiredTables));
});

it('removes individual tracking from an existing database and preserves record passports', () => {
  const db = new Database(':memory:');
  const dir = join(import.meta.dirname, 'migrations');
  const at = '2026-01-01T00:00:00.000Z';
  try {
    db.pragma('foreign_keys = OFF');
    db.exec('CREATE TABLE schema_migrations (version TEXT PRIMARY KEY, applied_at TEXT NOT NULL)');
    const earlier = readdirSync(dir)
      .filter(file => file.endsWith('.sqlite.sql') && file < '125')
      .sort();
    for (const file of earlier) {
      db.exec(readFileSync(join(dir, file), 'utf8'));
      db.prepare('INSERT INTO schema_migrations VALUES (?, ?)').run(
        file.replace('.sqlite.sql', ''),
        at
      );
    }
    db.pragma('foreign_keys = ON');
    db.exec(`
      INSERT INTO channel (workspace_id, code, label, created_at)
      VALUES ('default', 'battery', 'Battery', '${at}');
      INSERT INTO channel_passport (workspace_id, channel_code, public, serial_items)
      VALUES ('default', 'battery', 1, 1);
      INSERT INTO passport_registry (workspace_id, channel_code, environment, registrant, updated_at)
      VALUES ('default', 'battery', 'acceptance', 'demo', '${at}');
      INSERT INTO passport_access_grant
        (id, workspace_id, channel_code, name, audience, code_hash, prefix, created_at, expires_at)
      VALUES
        ('g1', 'default', 'battery', 'Agent', 'purchaser_agent', 'h1', 'p1', '${at}', '${at}'),
        ('g2', 'default', 'battery', 'Repairer', 'repair', 'h2', 'p2', '${at}', '${at}');
    `);
    // The attribute is not needed to show that the mapping goes
    db.pragma('foreign_keys = OFF');
    db.exec(`
      INSERT INTO channel_attribute_mapping
        (workspace_id, channel_code, attribute_id, target_field, transform)
      VALUES ('default', 'battery', 'a1', 'state_of_health',
        '{"unit":null,"decimals":null,"value_map":{},"locale_value_maps":{},"passport_access":"individual_battery"}');
    `);
    db.pragma('foreign_keys = ON');

    runSqliteMigrations(db);

    const tables = db.prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND name = ?");
    for (const name of retiredTables) expect(tables.get(name)).toBeUndefined();
    expect(db.pragma('table_info(channel_passport)')).not.toContainEqual(
      expect.objectContaining({ name: 'serial_items' })
    );
    expect(db.prepare('SELECT channel_code, public FROM channel_passport').all()).toEqual([
      { channel_code: 'battery', public: 1 }
    ]);
    expect(db.prepare('SELECT id FROM passport_access_grant').all()).toEqual([{ id: 'g2' }]);
    expect(db.prepare('SELECT * FROM channel_attribute_mapping').all()).toEqual([]);
    expect(db.pragma('foreign_key_check')).toEqual([]);
  } finally {
    db.close();
  }
});
