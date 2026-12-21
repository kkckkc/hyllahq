import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DatabaseAdapter } from '../database';
import { databases } from './databases';

const at = new Date('2026-01-01T12:00:00.000Z');
const later = new Date('2026-02-01T12:00:00.000Z');

for (const { driver, create, skip } of databases) {
  describe.skipIf(skip)(`workspace membership repository (${driver})`, () => {
    let db: DatabaseAdapter;
    let dispose: () => Promise<void>;
    let userId: string;

    const roles = async () =>
      (await db.workspaces.listMemberGrants('default')).map(grant => grant.role_id).sort();

    beforeEach(async () => {
      ({ db, dispose } = await create());
      userId = randomUUID();
      await db.auth.createUser({
        id: userId,
        username: 'jane',
        email: null,
        display_name: 'Jane',
        auth_provider: 'local',
        password_hash: null,
        is_active: true,
        is_admin: false,
        created_at: at,
        updated_at: at
      });
    });

    afterEach(() => dispose());

    it('creates a workspace and refuses a taken id', async () => {
      await db.workspaces.createWorkspace({
        id: 'hemma',
        name: 'Hemma',
        created_at: at
      });

      expect(await db.workspaces.getWorkspace('hemma')).toEqual({
        id: 'hemma',
        name: 'Hemma',
        created_at: at,
        environment: null,
        avatar_colour: null
      });
      expect((await db.workspaces.listWorkspaces()).map(workspace => workspace.id)).toEqual([
        'default',
        'hemma'
      ]);
      await expect(
        db.workspaces.createWorkspace({
          id: 'hemma',
          name: 'Other',
          created_at: at
        })
      ).rejects.toMatchObject({ code: 'unique' });
    });

    it('marks a workspace with an environment and an avatar colour', async () => {
      await db.workspaces.createWorkspace({
        id: 'hemma',
        name: 'Hemma',
        created_at: at,
        environment: 'staging',
        avatar_colour: 'teal'
      });
      expect(await db.workspaces.getWorkspace('hemma')).toMatchObject({
        environment: 'staging',
        avatar_colour: 'teal'
      });

      expect(await db.workspaces.updateWorkspace('hemma', { environment: 'demo' })).toBe(true);
      expect(await db.workspaces.getWorkspace('hemma')).toMatchObject({
        environment: 'demo',
        avatar_colour: 'teal'
      });

      await db.workspaces.updateWorkspace('hemma', { environment: null, avatar_colour: 'pink' });
      expect(await db.workspaces.getWorkspace('hemma')).toMatchObject({
        environment: null,
        avatar_colour: 'pink'
      });
      expect(await db.workspaces.getWorkspace('default')).toMatchObject({
        environment: null,
        avatar_colour: null
      });
      expect(await db.workspaces.updateWorkspace('missing', { environment: 'demo' })).toBe(false);
    });

    it('stores and replaces setup steps independently for each workspace', async () => {
      await db.workspaces.createWorkspace({ id: 'hemma', name: 'Hemma', created_at: at });
      expect(await db.workspaces.listSetupSteps('hemma')).toEqual([]);
      await db.workspaces.setSetupStep('hemma', 'locales', 'completed');
      await db.workspaces.setSetupStep('hemma', 'erp_import', 'skipped');
      await db.workspaces.setSetupStep('hemma', 'erp_import', 'completed');
      expect(await db.workspaces.listSetupSteps('hemma')).toEqual(
        expect.arrayContaining([
          { step: 'locales', status: 'completed' },
          { step: 'erp_import', status: 'completed' }
        ])
      );
      expect(await db.workspaces.listSetupSteps('default')).toEqual([]);
    });

    it('replaces the roles of a user, keeping the date of the ones that stay', async () => {
      await db.workspaces.setMemberRoles('default', userId, ['viewer'], at);
      await db.workspaces.setMemberRoles('default', userId, ['viewer', 'editor'], later);

      const grants = await db.workspaces.listMemberGrants('default');
      expect(grants.map(grant => [grant.role_id, grant.created_at])).toEqual([
        ['viewer', at],
        ['editor', later]
      ]);

      await db.workspaces.setMemberRoles('default', userId, ['editor'], later);
      expect(await roles()).toEqual(['editor']);
    });

    it('removes the user with an empty list', async () => {
      await db.workspaces.setMemberRoles('default', userId, ['viewer', 'editor'], at);
      await db.workspaces.setMemberRoles('default', userId, [], at);

      expect(await roles()).toEqual([]);
      expect(await db.workspaces.listUserGrants(userId)).toEqual([]);
    });

    it('lists the grants of a user with what the role grants, across workspaces', async () => {
      await db.workspaces.setMemberRoles('default', userId, ['editor'], at);

      const [grant, ...rest] = await db.workspaces.listUserGrants(userId);
      expect(rest).toEqual([]);
      expect(grant).toMatchObject({
        workspace_id: 'default',
        user_id: userId,
        role_id: 'editor',
        capabilities: ['data.edit', 'data.view', 'workspace.view'],
        catalogs: [],
        locales: [],
        created_at: at
      });
      expect(await db.workspaces.listUserGrants(userId, 'default')).toHaveLength(1);
      expect(await db.workspaces.listUserGrants(userId, 'other')).toEqual([]);
    });

    it('seeds the standard roles with their capabilities', async () => {
      await db.workspaces.setMemberRoles('default', userId, ['workspace_admin', 'viewer'], at);
      const byRole = Object.fromEntries(
        (await db.workspaces.listUserGrants(userId)).map(g => [g.role_id, g.capabilities])
      );
      expect(byRole['viewer']).toEqual(['data.view', 'workspace.view']);
      expect(byRole['workspace_admin']).toEqual([
        'audit.view',
        'data.edit',
        'data.view',
        'members.manage',
        'schema.edit',
        'workspace.view'
      ]);
    });

    it('limits a grant to catalogs and replaces the limit', async () => {
      for (const code of ['sweden', 'norway']) {
        await db.catalogs.createCatalog({
          workspace_id: 'default',
          code,
          label: code,
          created_at: at
        });
      }
      await db.workspaces.setMemberGrants(
        'default',
        userId,
        [
          {
            role_id: 'editor',
            catalogs: ['sweden', 'norway', 'sweden'],
            locales: [],
            attribute_groups: []
          }
        ],
        at
      );
      expect((await db.workspaces.listUserGrants(userId))[0]?.catalogs).toEqual([
        'norway',
        'sweden'
      ]);
      expect(await db.catalogs.isCatalogInUse('default', 'sweden')).toBe(true);

      await db.workspaces.setMemberGrants(
        'default',
        userId,
        [
          {
            role_id: 'editor',
            catalogs: [],
            locales: [],
            attribute_groups: []
          }
        ],
        later
      );
      const [grant] = await db.workspaces.listUserGrants(userId);
      expect(grant?.catalogs).toEqual([]);
      expect(grant?.created_at).toEqual(at);
      expect(await db.catalogs.isCatalogInUse('default', 'sweden')).toBe(false);
    });

    it('limits a grant to locales, alone or with catalogs, and replaces the limit', async () => {
      await db.catalogs.createCatalog({
        workspace_id: 'default',
        code: 'sweden',
        label: 'sweden',
        created_at: at
      });
      for (const code of ['sv-SE', 'da-DK']) {
        await db.locales.createLocale({
          workspace_id: 'default',
          code,
          label: code,
          fallback_code: null,
          enabled: true,
          created_at: at
        });
      }
      await db.workspaces.setMemberGrants(
        'default',
        userId,
        [
          {
            role_id: 'editor',
            catalogs: [],
            locales: ['sv-SE', 'da-DK', 'sv-SE'],
            attribute_groups: []
          }
        ],
        at
      );
      const [alone] = await db.workspaces.listUserGrants(userId);
      expect(alone).toMatchObject({
        catalogs: [],
        locales: ['da-DK', 'sv-SE']
      });
      expect(await db.locales.isLocaleInUse('default', 'sv-SE')).toBe(true);

      await db.workspaces.setMemberGrants(
        'default',
        userId,
        [
          {
            role_id: 'editor',
            catalogs: ['sweden'],
            locales: ['sv-SE'],
            attribute_groups: []
          }
        ],
        at
      );
      const [both] = await db.workspaces.listUserGrants(userId);
      expect(both).toMatchObject({ catalogs: ['sweden'], locales: ['sv-SE'] });
      expect(await db.locales.isLocaleInUse('default', 'da-DK')).toBe(false);

      await db.workspaces.setMemberRoles('default', userId, ['editor'], at);
      expect((await db.workspaces.listUserGrants(userId))[0]?.locales).toEqual([]);
      expect(await db.locales.isLocaleInUse('default', 'sv-SE')).toBe(false);
    });

    it('rejects a grant limited to an unknown locale', async () => {
      await expect(
        db.workspaces.setMemberGrants(
          'default',
          userId,
          [
            {
              role_id: 'editor',
              catalogs: [],
              locales: ['xx-XX'],
              attribute_groups: []
            }
          ],
          at
        )
      ).rejects.toMatchObject({ code: 'foreign' });
    });

    it('limits a grant to attribute groups, with other limits, and replaces the limit', async () => {
      const groupIds: string[] = [];
      for (const code of ['copy', 'tech']) {
        const id = randomUUID();
        groupIds.push(id);
        await db.attributes.createGroup({
          id,
          workspace_id: 'default',
          code,
          label: code,
          scope_kind: 'global',
          scope_id: null,
          sort_order: 0,
          sources: null,
          created_at: at,
          updated_at: at
        });
      }
      const [copy, tech] = groupIds as [string, string];
      await db.workspaces.setMemberGrants(
        'default',
        userId,
        [
          {
            role_id: 'editor',
            catalogs: [],
            locales: [],
            attribute_groups: [tech, copy, tech]
          }
        ],
        at
      );
      const [limited] = await db.workspaces.listUserGrants(userId);
      expect(limited?.attribute_groups).toEqual([copy, tech].sort());

      await db.workspaces.setMemberGrants(
        'default',
        userId,
        [
          {
            role_id: 'editor',
            catalogs: [],
            locales: [],
            attribute_groups: [copy]
          }
        ],
        at
      );
      expect((await db.workspaces.listUserGrants(userId))[0]?.attribute_groups).toEqual([copy]);
      // A group a grant is limited to cannot be deleted
      await expect(db.attributes.deleteGroup('default', copy)).rejects.toMatchObject({
        code: 'foreign'
      });

      await db.workspaces.setMemberRoles('default', userId, ['editor'], at);
      expect((await db.workspaces.listUserGrants(userId))[0]?.attribute_groups).toEqual([]);
      expect(await db.attributes.deleteGroup('default', copy)).toBe(true);
    });

    it('rejects a grant limited to an unknown attribute group', async () => {
      await expect(
        db.workspaces.setMemberGrants(
          'default',
          userId,
          [
            {
              role_id: 'editor',
              catalogs: [],
              locales: [],
              attribute_groups: ['nope']
            }
          ],
          at
        )
      ).rejects.toMatchObject({ code: 'foreign' });
    });

    it('rejects an unknown workspace, user, role or catalog', async () => {
      await expect(
        db.workspaces.setMemberRoles('nope', userId, ['viewer'], at)
      ).rejects.toMatchObject({ code: 'foreign' });
      await expect(
        db.workspaces.setMemberRoles('default', randomUUID(), ['viewer'], at)
      ).rejects.toMatchObject({ code: 'foreign' });
      await expect(
        db.workspaces.setMemberRoles('default', userId, ['wizard'], at)
      ).rejects.toMatchObject({ code: 'foreign' });
      await expect(
        db.workspaces.setMemberGrants(
          'default',
          userId,
          [
            {
              role_id: 'editor',
              catalogs: ['finland'],
              locales: [],
              attribute_groups: []
            }
          ],
          at
        )
      ).rejects.toMatchObject({ code: 'foreign' });
    });

    describe('roles', () => {
      const custom = (id: string, label: string, capabilities: string[]) => ({
        id,
        workspace_id: 'default',
        label,
        description: `${label} role`,
        is_system: false,
        capabilities,
        member_count: 0,
        created_at: at
      });

      it('lists the standard roles with the workspace roles and how many hold each', async () => {
        await db.workspaces.createRole(custom('writer', 'Writer', ['workspace.view']));
        await db.workspaces.setMemberRoles('default', userId, ['editor', 'writer'], at);

        const roles = await db.workspaces.listRoles('default');
        expect(roles.map(role => [role.id, role.is_system, role.member_count])).toEqual([
          ['editor', true, 1],
          ['viewer', true, 0],
          ['workspace_admin', true, 0],
          ['writer', false, 1]
        ]);
        expect(roles.find(role => role.id === 'writer')).toMatchObject({
          workspace_id: 'default',
          description: 'Writer role',
          capabilities: ['workspace.view']
        });
        expect((await db.workspaces.getRole('default', 'viewer'))?.is_system).toBe(true);
        expect(await db.workspaces.getRole('default', 'nope')).toBeNull();
        // Another workspace does not see it
        expect(await db.workspaces.getRole('other', 'writer')).toBeNull();
      });

      it('replaces the capabilities when it updates a custom role', async () => {
        await db.workspaces.createRole(custom('writer', 'Writer', ['workspace.view']));
        expect(
          await db.workspaces.updateRole('default', 'writer', {
            label: 'Authors',
            description: 'New',
            capabilities: ['workspace.view', 'data.view', 'data.edit']
          })
        ).toBe(true);
        expect(await db.workspaces.getRole('default', 'writer')).toMatchObject({
          label: 'Authors',
          description: 'New',
          capabilities: ['data.edit', 'data.view', 'workspace.view']
        });
      });

      it('leaves standard roles and other workspaces alone', async () => {
        const changes = {
          label: 'x',
          description: '',
          capabilities: ['workspace.view']
        };
        expect(await db.workspaces.updateRole('default', 'editor', changes)).toBe(false);
        expect(await db.workspaces.deleteRole('default', 'editor')).toBe(false);
        await db.workspaces.createRole(custom('writer', 'Writer', ['workspace.view']));
        expect(await db.workspaces.updateRole('other', 'writer', changes)).toBe(false);
        expect(await db.workspaces.deleteRole('other', 'writer')).toBe(false);
      });

      it('rejects a second role with the same label, ignoring case', async () => {
        await db.workspaces.createRole(custom('a', 'Writer', ['workspace.view']));
        await expect(
          db.workspaces.createRole(custom('b', 'writer', ['workspace.view']))
        ).rejects.toMatchObject({ code: 'unique' });
      });

      it('deletes a role nobody holds, and refuses one somebody does', async () => {
        await db.workspaces.createRole(custom('writer', 'Writer', ['workspace.view']));
        await db.workspaces.setMemberRoles('default', userId, ['writer'], at);
        await expect(db.workspaces.deleteRole('default', 'writer')).rejects.toMatchObject({
          code: 'foreign'
        });

        await db.workspaces.setMemberRoles('default', userId, [], at);
        expect(await db.workspaces.deleteRole('default', 'writer')).toBe(true);
        expect(await db.workspaces.getRole('default', 'writer')).toBeNull();
      });

      it('gives a custom role to a member', async () => {
        await db.workspaces.createRole(custom('writer', 'Writer', ['workspace.view', 'data.view']));
        await db.workspaces.setMemberRoles('default', userId, ['writer'], at);
        expect((await db.workspaces.listUserGrants(userId))[0]).toMatchObject({
          role_id: 'writer',
          capabilities: ['data.view', 'workspace.view']
        });
      });
    });
  });
}
