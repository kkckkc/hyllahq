import { describe, expect, it } from 'vitest';
import { type NavContext, PAGES, groupOf, groupPages, navEntries, settingsMenu } from './pages';

const admin: NavContext = {
  access: { isAdmin: true, grants: [] },
  user: { is_admin: false, can_manage_users: false }
};
const viewer: NavContext = {
  access: { isAdmin: false, grants: [{ capabilities: ['data.view'] }] as never },
  user: { is_admin: false, can_manage_users: false }
};

const names = (context: NavContext, section: Parameters<typeof navEntries>[1]) =>
  navEntries(context, section).map(entry =>
    entry.kind === 'page' ? entry.page.id : `group:${entry.group.id}`
  );

describe('navEntries', () => {
  it('lists one entry for each group, in the order of the pages', () => {
    expect(names(admin, 'top')).toEqual(['home', 'inbox']);
    expect(names(admin, 'inbox')).toEqual(['changes', 'conflicts', 'tasks']);
    expect(names(admin, 'products')).toEqual(['categories', 'assets']);
    expect(names(admin, 'manage')).toEqual([
      'group:model',
      'group:quality',
      'import-export',
      'group:publishing'
    ]);
    expect(names(admin, 'unlisted')).toEqual(['jobs']);
    expect(names(admin, 'system')).toEqual(['settings']);
  });

  it('opens a group at its first page the user may see', () => {
    const landing = (context: NavContext) =>
      navEntries(context, 'manage').find(
        entry => entry.kind === 'group' && entry.group.id === 'publishing'
      )!;
    expect(landing(admin)).toMatchObject({ to: '/$workspace/channels' });
    expect(landing(viewer)).toMatchObject({ to: '/$workspace/channels' });
  });

  it('still lists the groups with pages everyone sees while access loads', () => {
    expect(names({ access: undefined, user: undefined }, 'manage')).toEqual([
      'group:model',
      'group:quality',
      'import-export',
      'group:publishing'
    ]);
  });
});

describe('groupPages', () => {
  it('lists the pages of a group in the order they are listed', () => {
    expect(groupPages(admin, 'model').map(page => page.id)).toEqual([
      'attributes',
      'entity-types',
      'relation-types',
      'asset-roles',
      'rules',
      'suggest-model'
    ]);
    expect(groupPages(admin, 'quality').map(page => page.id)).toEqual([
      'data-quality',
      'anomalies',
      'translations'
    ]);
    expect(groupPages(admin, 'publishing').map(page => page.id)).toEqual([
      'channels',
      'deliveries',
      'releases'
    ]);
  });

  it('skips the pages the user may not see', () => {
    expect(groupPages(viewer, 'quality').map(page => page.id)).toEqual([
      'data-quality',
      'anomalies'
    ]);
  });

  it('keeps every page of a group in the section of the group', () => {
    const sections = { model: 'manage', publishing: 'manage' } as const;
    for (const page of PAGES) {
      const group = groupOf(page);
      if (group && group in sections) {
        expect(page.section).toBe(sections[group as keyof typeof sections]);
      }
    }
  });
});

describe('settingsMenu', () => {
  const menu = (context: NavContext) =>
    settingsMenu(context).map(({ group, pages }) => [group.id, pages.map(page => page.id)]);

  it('lists the pages under their headings', () => {
    expect(
      menu({ access: admin.access, user: { is_admin: true, can_manage_users: true } })
    ).toEqual([
      [
        'workspace',
        ['workspace-setup', 'workspace-appearance', 'ai', 'copy-model', 'shared-workspaces']
      ],
      ['language', ['languages', 'glossary', 'spelling']],
      ['access', ['members', 'suppliers', 'audit-log']],
      ['approvals', ['change-policy', 'release-policy']],
      ['integrations', ['service-accounts', 'api-tokens', 'webhooks', 'external-connectors']],
      ['system', ['users', 'system-jobs']]
    ]);
  });

  it('leaves out headings without a page the user may see', () => {
    expect(menu(viewer)).toEqual([
      ['language', ['languages', 'spelling']],
      ['integrations', ['api-tokens', 'webhooks']]
    ]);
  });

  it('has a heading for every page of the settings', () => {
    const listed = PAGES.filter(page => page.section === 'settings');
    expect(listed.filter(page => !('settingsGroup' in page))).toEqual([]);
  });
});
