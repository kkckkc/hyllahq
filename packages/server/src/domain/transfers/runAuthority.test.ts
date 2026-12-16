import type { Access } from '@hyllahq/api-types/permissions';
import { describe, expect, it } from 'vitest';
import { coversRun, reachAtStart, requiredReach } from './runAuthority';

const everything: Access = {
  isAdmin: false,
  grants: [{ capabilities: ['workspace.view', 'data.view', 'data.edit'] }]
};

const limited = (scope: {
  catalogs?: string[];
  locales?: string[];
  attributeGroups?: string[];
}): Access => ({
  isAdmin: false,
  grants: [{ capabilities: ['workspace.view', 'data.view', 'data.edit'], scope }]
});

describe('reachAtStart', () => {
  it('keeps the data capabilities the kind of run uses, with their limits', () => {
    const access = limited({ catalogs: ['web'] });
    expect(reachAtStart(access, 'export')).toEqual([
      { capabilities: ['data.view'], scope: { catalogs: ['web'] } }
    ]);
    expect(reachAtStart(access, 'import')).toEqual([
      {
        capabilities: ['data.view', 'data.edit'],
        scope: { catalogs: ['web'] }
      }
    ]);
  });

  it('gives an administrator all data', () => {
    expect(reachAtStart({ isAdmin: true, grants: [] }, 'export')).toEqual([
      { capabilities: ['data.view'] }
    ]);
  });
});

describe('coversRun', () => {
  const all = requiredReach({
    reach: [{ capabilities: ['data.view', 'data.edit'] }]
  });

  it.each([{ catalogs: ['web'] }, { locales: ['en'] }, { attributeGroups: ['g'] }])(
    'refuses a caller limited to %o a run reaching everything',
    scope => {
      expect(coversRun(limited(scope), all, 'data.view')).toBe(false);
      expect(coversRun(everything, all, 'data.view')).toBe(true);
    }
  );

  it('accepts a caller whose limits include those of the run', () => {
    const run = requiredReach({
      reach: [{ capabilities: ['data.view'], scope: { catalogs: ['web'] } }]
    });
    expect(coversRun(limited({ catalogs: ['web', 'print'] }), run, 'data.view')).toBe(true);
    expect(coversRun(limited({ catalogs: ['print'] }), run, 'data.view')).toBe(false);
  });

  it('asks for every grant of the run', () => {
    const run = requiredReach({
      reach: [
        { capabilities: ['data.view'], scope: { catalogs: ['web'] } },
        { capabilities: ['data.view'], scope: { catalogs: ['print'] } }
      ]
    });
    expect(coversRun(limited({ catalogs: ['web'] }), run, 'data.view')).toBe(false);
    expect(coversRun(limited({ catalogs: ['web', 'print'] }), run, 'data.view')).toBe(true);
  });

  it('asks for the capability itself', () => {
    const reader: Access = {
      isAdmin: false,
      grants: [{ capabilities: ['data.view'] }]
    };
    expect(coversRun(reader, all, 'data.view')).toBe(true);
    expect(coversRun(reader, all, 'data.edit')).toBe(false);
  });

  it('lets an administrator into any run', () => {
    expect(coversRun({ isAdmin: true, grants: [] }, all, 'data.edit')).toBe(true);
  });
});

describe('requiredReach', () => {
  it('counts a run stored without a reach as reaching all data', () => {
    expect(coversRun(limited({ catalogs: ['web'] }), requiredReach({}), 'data.view')).toBe(false);
    expect(coversRun(everything, requiredReach({}), 'data.view')).toBe(true);
  });

  it('holds an older run started by a token to the limits of that token', () => {
    const run = requiredReach({
      token_grant: {
        capabilities: ['data.view'],
        scope: { catalogs: ['web'] }
      }
    });
    expect(coversRun(limited({ catalogs: ['web'] }), run, 'data.view')).toBe(true);
    expect(coversRun(limited({ catalogs: ['print'] }), run, 'data.view')).toBe(false);
  });
});
