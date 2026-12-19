import { describe, expect, it } from 'vitest';
import { type NavContext, PAGES, groupOf, groupPages, navEntries, childLabel } from './pages';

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
    expect(names(admin, 'top')).toEqual(['home', 'group:inbox']);
    expect(names(admin, 'products')).toEqual(['categories', 'assets']);
    expect(names(admin, 'manage')).toEqual([
      'group:model',
      'group:distribution',
      'group:quality',
      'group:data'
    ]);
    expect(names(admin, 'system')).toEqual(['settings']);
  });

  it('opens a group at its first page the user may see', () => {
    const landing = (context: NavContext) =>
      navEntries(context, 'manage').find(
        entry => entry.kind === 'group' && entry.group.id === 'data'
      )!;
    expect(landing(admin)).toMatchObject({ to: '/$workspace/import' });
    expect(landing(viewer)).toMatchObject({ to: '/$workspace/import-sources' });
  });

  it('still lists the groups with pages everyone sees while access loads', () => {
    expect(names({ access: undefined, user: undefined }, 'manage')).toEqual([
      'group:model',
      'group:distribution',
      'group:quality',
      'group:data'
    ]);
  });
});

describe('groupPages', () => {
  it('lists the pages of a group in the order they are listed', () => {
    expect(groupPages(admin, 'inbox').map(page => page.id)).toEqual([
      'inbox',
      'changes',
      'conflicts',
      'tasks'
    ]);
    expect(groupPages(admin, 'model').map(page => page.id)).toEqual([
      'attributes',
      'entity-types',
      'relation-types',
      'asset-roles',
      'rules',
      'suggest-model'
    ]);
    expect(groupPages(admin, 'distribution').map(page => page.id)).toEqual([
      'catalogs',
      'channels'
    ]);
    expect(groupPages(admin, 'quality').map(page => page.id)).toEqual([
      'completeness',
      'translations',
      'quality',
      'anomalies'
    ]);
    expect(groupPages(admin, 'data').map(page => page.id)).toEqual([
      'import',
      'import-sources',
      'jobs'
    ]);
  });

  it('skips the pages the user may not see', () => {
    expect(groupPages(viewer, 'data').map(page => page.id)).toEqual(['import-sources', 'jobs']);
  });

  it('labels the inbox page Notifications', () => {
    const inbox = PAGES.find(page => page.id === 'inbox')!;
    expect(childLabel(inbox)).toBe('Notifications');
    expect(childLabel(PAGES.find(page => page.id === 'changes')!)).toBe('Changes');
  });

  it('keeps every page of a group in the section of the group', () => {
    const sections = { inbox: 'top', model: 'manage', distribution: 'manage' } as const;
    for (const page of PAGES) {
      const group = groupOf(page);
      if (group && group in sections) {
        expect(page.section).toBe(sections[group as keyof typeof sections]);
      }
    }
  });
});
