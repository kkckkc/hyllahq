import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { runSqliteMigrations } from './migrate';

const dir = join(import.meta.dirname, 'migrations');

describe('023_roles_and_grants migration (SQLite)', () => {
  it('turns role assignments into grants that grant the same', () => {
    const db = new Database(':memory:');
    db.pragma('foreign_keys = ON');
    db.exec('CREATE TABLE schema_migrations (version TEXT PRIMARY KEY, applied_at TEXT NOT NULL)');
    const earlier = readdirSync(dir)
      .filter(file => file.endsWith('.sqlite.sql') && file < '023')
      .sort();
    for (const file of earlier) {
      db.exec(readFileSync(join(dir, file), 'utf8'));
      db.prepare('INSERT INTO schema_migrations VALUES (?, ?)').run(
        file.replace('.sqlite.sql', ''),
        'now'
      );
    }

    const at = '2026-01-01T00:00:00.000Z';
    const user = db.prepare(
      `INSERT INTO app_user (id, username, display_name, auth_provider, is_active, is_admin,
         created_at, updated_at) VALUES (?, ?, ?, 'local', 1, 0, ?, ?)`
    );
    user.run('u1', 'jane', 'Jane', at, at);
    user.run('u2', 'joe', 'Joe', at, at);
    const assign = db.prepare(
      `INSERT INTO workspace_member_role (workspace_id, user_id, role, created_at)
       VALUES ('default', ?, ?, ?)`
    );
    assign.run('u1', 'editor', at);
    assign.run('u1', 'viewer', at);
    assign.run('u2', 'mystery', at);

    runSqliteMigrations(db);

    expect(
      db
        .prepare('SELECT user_id, role_id, created_at FROM member_grant ORDER BY user_id, role_id')
        .all()
    ).toEqual([
      { user_id: 'u1', role_id: 'editor', created_at: at },
      { user_id: 'u1', role_id: 'viewer', created_at: at }
    ]);
    expect(
      db
        .prepare(
          `SELECT role_id, group_concat(capability) AS capabilities FROM
             (SELECT * FROM role_capability ORDER BY capability) GROUP BY role_id ORDER BY role_id`
        )
        .all()
    ).toEqual([
      { role_id: 'editor', capabilities: 'data.edit,data.view,workspace.view' },
      { role_id: 'viewer', capabilities: 'data.view,workspace.view' },
      {
        role_id: 'workspace_admin',
        capabilities: 'audit.view,data.edit,data.view,members.manage,schema.edit,workspace.view'
      }
    ]);
    expect(db.prepare('SELECT id, workspace_id, is_system FROM role ORDER BY id').all()).toEqual([
      { id: 'editor', workspace_id: null, is_system: 1 },
      { id: 'viewer', workspace_id: null, is_system: 1 },
      { id: 'workspace_admin', workspace_id: null, is_system: 1 }
    ]);
    expect(
      db.prepare("SELECT name FROM sqlite_master WHERE name = 'workspace_member_role'").all()
    ).toEqual([]);
  });
});
