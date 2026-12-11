import { describe, expect, it } from 'vitest';
import { createProblem } from './transferSupport';

describe('createProblem', () => {
  const scoped = {
    isAdmin: false,
    grants: [{ capabilities: ['data.edit' as const], scope: { catalogs: ['web'] } }]
  };

  it('lets a user who may edit everything create records anywhere', () => {
    expect(createProblem({ isAdmin: true, grants: [] }, [])).toBeNull();
    expect(
      createProblem({ isAdmin: false, grants: [{ capabilities: ['data.edit'] }] }, [])
    ).toBeNull();
  });

  it('holds a user limited to catalogs to those catalogs', () => {
    expect(createProblem(scoped, ['web'])).toBeNull();
    expect(createProblem(scoped, [])).toBe('You can only add records to some catalogs');
    expect(createProblem(scoped, ['web', 'print'])).toBe('You do not have access to catalog print');
  });
});
