import { describe, expect, it } from 'vitest';
import {
  authorize,
  attributeGroupsAnywhere,
  beyondOwner,
  narrowToOwner,
  attributeGroupsOf,
  authorizeSomewhere,
  isAttributeReached,
  capabilityProblem,
  catalogLocaleScopesOf,
  scopeProblem,
  type Access,
  type Grant,
  grantsOf,
  localesOf,
  scopeOf
} from './permissions';

const access = (grants: Grant[], isAdmin = false): Access => ({
  isAdmin,
  grants
});
const scoped = (...catalogs: string[]): Grant => ({
  capabilities: ['workspace.view', 'data.view', 'data.edit'],
  scope: { catalogs }
});

describe('authorize', () => {
  it('grants what the roles grant and nothing more', () => {
    const editor = access(grantsOf(['editor']));
    expect(authorize(editor, 'data.edit')).toBe(true);
    expect(authorize(editor, 'data.view')).toBe(true);
    expect(authorize(editor, 'schema.edit')).toBe(false);
    expect(authorize(access(grantsOf(['viewer'])), 'data.edit')).toBe(false);
  });

  it('adds up several grants and ignores unknown roles', () => {
    expect(authorize(access(grantsOf(['viewer', 'editor'])), 'data.edit')).toBe(true);
    expect(authorize(access(grantsOf(['nope'])), 'workspace.view')).toBe(false);
  });

  it('lets platform administrators do everything', () => {
    expect(authorize(access([], true), 'members.manage')).toBe(true);
  });

  it('limits a scoped grant to records in its catalogs', () => {
    const user = access([scoped('web')]);
    expect(authorize(user, 'data.edit', { catalogs: ['web', 'print'] })).toBe(true);
    expect(authorize(user, 'data.edit', { catalogs: ['print'] })).toBe(false);
    expect(authorize(user, 'data.view', { catalogs: [] })).toBe(false);
  });

  it('never lets a scoped grant satisfy a workspace-level check on records', () => {
    expect(authorize(access([scoped('web')]), 'data.edit')).toBe(false);
  });

  it('lets any grant into the workspace, but only unscoped grants hold the rest', () => {
    const user = access([scoped('web')]);
    expect(authorize(user, 'workspace.view')).toBe(true);
    const manager: Grant = {
      capabilities: ['workspace.view', 'members.manage'],
      scope: { catalogs: ['web'] }
    };
    expect(authorize(access([manager]), 'members.manage')).toBe(false);
  });

  it('takes the union of scoped and unscoped grants', () => {
    const user = access([scoped('web'), ...grantsOf(['viewer'])]);
    expect(authorize(user, 'data.view')).toBe(true);
    expect(authorize(user, 'data.edit', { catalogs: ['web'] })).toBe(true);
    expect(authorize(user, 'data.edit', { catalogs: ['print'] })).toBe(false);
  });
});

describe('authorizeSomewhere and scopeOf', () => {
  it('tells whether the capability reaches any data', () => {
    expect(authorizeSomewhere(access([scoped('web')]), 'data.edit')).toBe(true);
    expect(authorizeSomewhere(access(grantsOf(['viewer'])), 'data.edit')).toBe(false);
  });

  it('limits approving to the catalogs of its grant, like editing', () => {
    const approver = access([
      {
        capabilities: ['workspace.view', 'data.view', 'data.approve'],
        scope: { catalogs: ['web'] }
      }
    ]);
    expect(authorize(approver, 'data.approve', { catalogs: ['web'] })).toBe(true);
    expect(authorize(approver, 'data.approve', { catalogs: ['print'] })).toBe(false);
    expect(authorize(access(grantsOf(['editor'])), 'data.approve')).toBe(false);
    expect(authorize(access(grantsOf(['workspace_admin'])), 'data.approve')).toBe(true);
  });

  it('lists the catalogs a capability reaches', () => {
    expect(scopeOf(access(grantsOf(['editor'])), 'data.edit')).toBe('all');
    expect(scopeOf(access([scoped('web', 'print'), scoped('web')]), 'data.edit')).toEqual([
      'print',
      'web'
    ]);
    expect(scopeOf(access(grantsOf(['viewer'])), 'data.edit')).toEqual([]);
    expect(scopeOf(access([], true), 'data.edit')).toBe('all');
  });
});

describe('scopeProblem', () => {
  it('lets roles about records be limited to catalogs', () => {
    expect(scopeProblem(['workspace.view', 'data.view', 'data.edit'])).toBeNull();
  });

  it('names what keeps a role from being limited', () => {
    expect(scopeProblem(['workspace.view', 'data.view', 'schema.edit'])).toContain(
      'Edit the schema'
    );
  });
});

describe('capabilityProblem', () => {
  it('asks for what a role needs to work', () => {
    expect(capabilityProblem(['workspace.view'])).toBeNull();
    expect(capabilityProblem(['workspace.view', 'data.view', 'data.edit'])).toBeNull();
    expect(capabilityProblem(['data.view'])).toMatch(/Enter the workspace/);
    expect(capabilityProblem([])).toMatch(/Enter the workspace/);
    expect(capabilityProblem(['workspace.view', 'data.edit'])).toMatch(/View records/);
    expect(capabilityProblem(['workspace.view', 'data.approve'])).toMatch(/View records/);
    expect(capabilityProblem(['workspace.view', 'data.view', 'data.approve'])).toBeNull();
  });
});

describe('locale scope', () => {
  const translator = (...locales: string[]): Grant => ({
    capabilities: ['workspace.view', 'data.view', 'data.edit'],
    scope: { locales }
  });
  const limited = (catalogs: string[], locales: string[]): Grant => ({
    capabilities: ['workspace.view', 'data.view', 'data.edit'],
    scope: { catalogs, locales }
  });

  it('edits values at its locales only, and reads locale-independent ones', () => {
    const user = access([translator('sv_SE')]);
    expect(authorize(user, 'data.edit', { catalogs: ['a'], locale: 'sv_SE' })).toBe(true);
    expect(authorize(user, 'data.edit', { catalogs: ['a'], locale: 'en_US' })).toBe(false);
    expect(authorize(user, 'data.view', { catalogs: ['a'], locale: 'en_US' })).toBe(false);
    expect(authorize(user, 'data.view', { catalogs: ['a'], locale: '' })).toBe(true);
    expect(authorize(user, 'data.edit', { catalogs: ['a'], locale: '' })).toBe(false);
  });

  it('can read a record but not edit it as such', () => {
    const user = access([translator('sv_SE')]);
    expect(authorize(user, 'data.view', { catalogs: ['a'] })).toBe(true);
    expect(authorize(user, 'data.edit', { catalogs: ['a'] })).toBe(false);
    expect(scopeOf(user, 'data.view')).toBe('all');
    expect(scopeOf(user, 'data.edit')).toEqual([]);
  });

  it('combines with catalogs using AND', () => {
    const user = access([limited(['a'], ['sv_SE'])]);
    expect(authorize(user, 'data.edit', { catalogs: ['a'], locale: 'sv_SE' })).toBe(true);
    expect(authorize(user, 'data.edit', { catalogs: ['b'], locale: 'sv_SE' })).toBe(false);
    expect(authorize(user, 'data.edit', { catalogs: ['a'], locale: 'en_US' })).toBe(false);
    expect(scopeOf(user, 'data.view')).toEqual(['a']);
  });

  it('does not mix the dimensions of different grants', () => {
    const user = access([scoped('a'), translator('sv_SE')]);
    expect(authorize(user, 'data.edit', { catalogs: ['a'], locale: 'en_US' })).toBe(true);
    expect(authorize(user, 'data.edit', { catalogs: ['b'], locale: 'sv_SE' })).toBe(true);
    expect(authorize(user, 'data.edit', { catalogs: ['b'], locale: 'en_US' })).toBe(false);
    expect(scopeOf(user, 'data.edit')).toEqual(['a']);
    expect(localesOf(user, 'data.edit', { catalogs: ['a'] })).toBe('all');
    expect(localesOf(user, 'data.edit', { catalogs: ['b'] })).toEqual(['sv_SE']);
  });

  it('lists the locales reached', () => {
    const user = access([limited(['a'], ['sv_SE']), limited(['a'], ['da_DK'])]);
    expect(localesOf(user, 'data.edit', { catalogs: ['a'] })).toEqual(['da_DK', 'sv_SE']);
    expect(localesOf(user, 'data.edit', { catalogs: ['b'] })).toEqual([]);
    expect(localesOf(access([], true), 'data.edit')).toBe('all');
  });

  it('is not a whole-workspace grant', () => {
    expect(authorize(access([translator('sv_SE')]), 'data.view')).toBe(false);
  });
});

describe('attribute group scope', () => {
  const marketing = (...attributeGroups: string[]): Grant => ({
    capabilities: ['workspace.view', 'data.view', 'data.edit'],
    scope: { attributeGroups }
  });
  const limited = (scope: Grant['scope']): Grant => ({
    capabilities: ['workspace.view', 'data.view', 'data.edit'],
    scope
  });

  it('edits and reads attributes in its groups only', () => {
    const user = access([marketing('copy')]);
    expect(
      authorize(user, 'data.edit', {
        catalogs: ['a'],
        attributeGroups: ['copy']
      })
    ).toBe(true);
    expect(
      authorize(user, 'data.edit', {
        catalogs: ['a'],
        attributeGroups: ['tech']
      })
    ).toBe(false);
    expect(
      authorize(user, 'data.view', {
        catalogs: ['a'],
        attributeGroups: ['tech']
      })
    ).toBe(false);
  });

  it('reaches an attribute in several groups through any of them', () => {
    const user = access([marketing('copy')]);
    expect(authorize(user, 'data.edit', { attributeGroups: ['tech', 'copy'] })).toBe(true);
  });

  it('reads an attribute in no group, but never changes it', () => {
    const user = access([marketing('copy')]);
    expect(authorize(user, 'data.view', { attributeGroups: [] })).toBe(true);
    expect(authorize(user, 'data.edit', { attributeGroups: [] })).toBe(false);
    expect(
      authorize(access([limited(undefined)]), 'data.edit', {
        attributeGroups: []
      })
    ).toBe(true);
  });

  it('can read a record but not edit it as such', () => {
    const user = access([marketing('copy')]);
    expect(authorize(user, 'data.view', { catalogs: ['a'] })).toBe(true);
    expect(authorize(user, 'data.edit', { catalogs: ['a'] })).toBe(false);
    expect(scopeOf(user, 'data.view')).toBe('all');
    expect(scopeOf(user, 'data.edit')).toEqual([]);
    expect(authorize(user, 'data.view')).toBe(false);
  });

  it('combines with catalogs and locales using AND', () => {
    const user = access([
      limited({
        catalogs: ['a'],
        locales: ['sv_SE'],
        attributeGroups: ['copy']
      })
    ]);
    const ok = { catalogs: ['a'], locale: 'sv_SE', attributeGroups: ['copy'] };
    expect(authorize(user, 'data.edit', ok)).toBe(true);
    expect(authorize(user, 'data.edit', { ...ok, catalogs: ['b'] })).toBe(false);
    expect(authorize(user, 'data.edit', { ...ok, locale: 'en_US' })).toBe(false);
    expect(authorize(user, 'data.edit', { ...ok, attributeGroups: ['tech'] })).toBe(false);
  });

  it('does not mix the dimensions of different grants', () => {
    const user = access([limited({ catalogs: ['a'] }), marketing('copy')]);
    expect(
      authorize(user, 'data.edit', {
        catalogs: ['a'],
        attributeGroups: ['tech']
      })
    ).toBe(true);
    expect(
      authorize(user, 'data.edit', {
        catalogs: ['b'],
        attributeGroups: ['copy']
      })
    ).toBe(true);
    expect(
      authorize(user, 'data.edit', {
        catalogs: ['b'],
        attributeGroups: ['tech']
      })
    ).toBe(false);
    expect(attributeGroupsOf(user, 'data.edit', { catalogs: ['a'] })).toBe('all');
    expect(attributeGroupsOf(user, 'data.edit', { catalogs: ['b'] })).toEqual(['copy']);
  });

  it('lists the groups reached', () => {
    const user = access([
      limited({ catalogs: ['a'], attributeGroups: ['copy'] }),
      limited({ catalogs: ['a'], attributeGroups: ['tech'] })
    ]);
    expect(attributeGroupsOf(user, 'data.edit', { catalogs: ['a'] })).toEqual(['copy', 'tech']);
    expect(attributeGroupsOf(user, 'data.edit', { catalogs: ['b'] })).toEqual([]);
    expect(attributeGroupsAnywhere(user, 'data.edit')).toEqual(['copy', 'tech']);
    expect(attributeGroupsOf(access([], true), 'data.edit')).toBe('all');
    expect(isAttributeReached('all', [])).toBe(true);
    expect(isAttributeReached(['copy'], ['tech', 'copy'])).toBe(true);
    expect(isAttributeReached(['copy'], [])).toBe(false);
  });
});

describe('narrowToOwner and beyondOwner', () => {
  const excess = (requested: Grant, owner: Access) =>
    beyondOwner(requested, narrowToOwner(requested, owner));
  const view = (scope?: Grant['scope']): Grant => ({ capabilities: ['data.view'], scope });

  it('gives an administrator what is asked, without making the token one', () => {
    const narrowed = narrowToOwner(view({ catalogs: ['a'] }), access([], true));
    expect(narrowed).toEqual({ isAdmin: false, grants: [view({ catalogs: ['a'] })] });
  });

  it('keeps only what the limits have in common', () => {
    const owner = access([view({ catalogs: ['a', 'b'] })]);
    expect(narrowToOwner(view({ catalogs: ['b', 'c'] }), owner).grants).toEqual([
      view({ catalogs: ['b'] })
    ]);
    expect(narrowToOwner(view({ catalogs: ['c'] }), owner).grants).toEqual([]);
  });

  it('wants every combination asked for reached by some grant', () => {
    const owner = access([
      view({ catalogs: ['a'], locales: ['sv-SE'] }),
      view({ catalogs: ['b'], locales: ['da-DK'] })
    ]);
    expect(excess(view({ catalogs: ['a'], locales: ['sv-SE'] }), owner)).toEqual([]);
    expect(excess(view({ catalogs: ['a', 'b'], locales: ['sv-SE'] }), owner)).toEqual([
      'data.view'
    ]);
    expect(excess(view({ catalogs: ['a'] }), owner)).toEqual(['data.view']);
  });
});

describe('catalogLocaleScopesOf', () => {
  const reader = (scope?: Grant['scope']): Grant => ({
    capabilities: ['workspace.view', 'data.view'],
    ...(scope === undefined ? {} : { scope })
  });

  it('reaches everything for an unrestricted reader or an administrator', () => {
    expect(catalogLocaleScopesOf(access([reader()]))).toBe('all');
    expect(catalogLocaleScopesOf(access([reader({ attributeGroups: ['g'] })]))).toBe('all');
    expect(catalogLocaleScopesOf(access([], true))).toBe('all');
  });

  it('keeps the catalogs and locales of each grant together', () => {
    expect(
      catalogLocaleScopesOf(
        access([
          reader({ catalogs: ['a'], locales: ['en'] }),
          reader({ catalogs: ['b'], locales: ['sv-SE'] }),
          reader({ catalogs: ['b'], locales: ['sv-SE'], attributeGroups: ['g'] }),
          reader({ catalogs: ['c'] }),
          reader({ locales: ['da-DK'] }),
          { capabilities: ['workspace.view'] }
        ])
      )
    ).toEqual([
      { catalogs: ['a'], locales: ['en'] },
      { catalogs: ['b'], locales: ['sv-SE'] },
      { catalogs: ['c'] },
      { locales: ['da-DK'] }
    ]);
  });
});

describe('values of a catalog', () => {
  const user = access([{ capabilities: ['data.view', 'data.edit'], scope: { catalogs: ['a'] } }]);
  const may = (capability: 'data.view' | 'data.edit', valueCatalog?: string) =>
    authorize(user, capability, {
      catalogs: ['a', 'b'],
      ...(valueCatalog === undefined ? {} : { valueCatalog })
    });

  it('are for changing in the catalogs of the grant, and for reading in the others', () => {
    expect(['a', 'b', ''].map(catalog => may('data.edit', catalog))).toEqual([true, false, false]);
    expect(['a', 'b', ''].map(catalog => may('data.view', catalog))).toEqual([true, true, true]);
    // The record itself
    expect(may('data.edit')).toBe(true);
  });

  it('are all for changing without a limit to catalogs', () => {
    const everywhere = access([{ capabilities: ['data.edit'] }]);
    expect(authorize(everywhere, 'data.edit', { catalogs: ['a'], valueCatalog: '' })).toBe(true);
  });
});
