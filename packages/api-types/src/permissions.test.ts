import { describe, expect, it } from 'vitest';
import {
  authorize,
  authorizeSomewhere,
  capabilityProblem,
  scopeProblem,
  type Access,
  type Grant,
  grantsOf,
  scopeOf
} from './permissions';

const access = (grants: Grant[], isAdmin = false): Access => ({ isAdmin, grants });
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
  });
});
