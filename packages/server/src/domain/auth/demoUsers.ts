import { randomUUID } from 'node:crypto';
import type { WorkspaceRole } from '@hyllahq/api-types/permissions';
import type { PasswordHasher } from '../../auth/passwordHasher';
import type { DatabaseAdapter } from '../../db/database';
import { requireAcceptablePassword } from './passwordChecks';

const demoPassword = 'Cedar-trail-62';

const accounts: { name: string; display: string; role: WorkspaceRole; translator?: true }[] = [
  { name: 'demo-workspace-admin', display: 'Maja Lind', role: 'workspace_admin' },
  { name: 'demo-editor', display: 'Elias Berg', role: 'editor' },
  { name: 'demo-viewer', display: 'Nora Holm', role: 'viewer' },
  { name: 'demo-translator', display: 'Liv Nyström', role: 'editor', translator: true }
];

/** Creates local demo members after bootstrap has reset the workspace and seeded its catalogs. */
export const seedDemoUsers = async (
  db: DatabaseAdapter,
  hasher: PasswordHasher,
  workspaceId = 'default'
) =>
  db.core.transaction(async tx => {
    const now = new Date();
    const users = [];
    for (const { name, display, role, translator } of accounts) {
      let username = name;
      for (let suffix = 2; await tx.auth.getUserByUsername(username); suffix++) {
        username = `${name}-${suffix}`;
      }
      requireAcceptablePassword(demoPassword, { username, display_name: display, email: null });
      const user = await tx.auth.createUser({
        id: randomUUID(),
        username,
        display_name: display,
        email: null,
        auth_provider: 'local',
        password_hash: await hasher.hash(demoPassword),
        is_admin: false,
        is_active: true,
        created_at: now,
        updated_at: now
      });
      await tx.workspaces.setMemberGrants(
        workspaceId,
        user.id,
        [
          {
            role_id: role,
            catalogs: translator ? ['retail'] : [],
            locales: translator ? ['sv-SE'] : [],
            attribute_groups: []
          }
        ],
        now
      );
      users.push({ username, role: translator ? 'Retail editor (sv-SE)' : role });
    }
    return users;
  });
