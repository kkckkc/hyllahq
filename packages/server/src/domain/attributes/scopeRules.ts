import type { Scope } from '@hyllahq/api-types/attributesContract';
import type { ScopeDb } from './db/attributesDatabase';

/** Who uses an item: a base group or requirement of a type has no family. */
export type ScopeUser = { entity_type_id: string; family_id: string | null };

export const toScope = (row: ScopeDb): Scope =>
  row.scope_kind === 'global' || row.scope_id === null
    ? { kind: 'global' }
    : { kind: row.scope_kind, id: row.scope_id };

export const toScopeDb = (scope: Scope): ScopeDb =>
  scope.kind === 'global'
    ? { scope_kind: 'global', scope_id: null }
    : { scope_kind: scope.kind, scope_id: scope.id };

/** Plugin items are visible globally, so they count as global here. */
const breadth = (scope: Scope) =>
  scope.kind === 'family' ? 0 : scope.kind === 'entity_type' ? 1 : 2;

export const isWider = (from: Scope, to: Scope) => breadth(to) > breadth(from);
export const isNarrower = (from: Scope, to: Scope) => breadth(to) < breadth(from);

/** Global and plugin items show in global views; the rest are local. */
export const isLocal = (scope: Scope) => scope.kind === 'entity_type' || scope.kind === 'family';

export const describeScope = (scope: Scope) =>
  scope.kind === 'global' ? 'global' : `${scope.kind.replace('_', ' ')} ${scope.id}`;

/**
 * Entity type scope is a hard constraint: an item scoped to one type cannot be used by another.
 * Family scope is a soft guard: another family may use it, with a warning that offers promotion.
 */
export const checkScopeUse = (
  scope: Scope,
  user: ScopeUser,
  name: string
): { error?: string; warning?: string } => {
  if (scope.kind === 'entity_type' && scope.id !== user.entity_type_id) {
    return {
      error: `${name} is scoped to another entity type and cannot be used here`
    };
  }
  if (scope.kind === 'family' && scope.id !== user.family_id) {
    return {
      warning: `${name} is local to another family; consider promoting it to a wider scope`
    };
  }
  return {};
};

/** Whether anything outside `target` uses the item, which blocks demoting it to `target`. */
export const isUsedOutside = (target: Scope, users: ScopeUser[]) => {
  if (target.kind === 'entity_type') return users.some(u => u.entity_type_id !== target.id);
  if (target.kind === 'family') return users.some(u => u.family_id !== target.id);
  return false;
};

/**
 * Promoting widens the scope in one step. A family scoped item can only move to the entity type
 * of that family or to global; `familyTypeId` is the type of the item's current family.
 */
export const checkPromotion = (
  from: Scope,
  to: Scope,
  familyTypeId: string | null
): string | null => {
  if (to.kind === 'plugin' || from.kind === 'plugin') {
    return 'Plugin items are managed by their plugin';
  }
  if (!isWider(from, to)) return 'The new scope must be wider than the current one';
  if (from.kind === 'family' && to.kind === 'entity_type' && to.id !== familyTypeId) {
    return 'A family item can only be promoted to the entity type of that family';
  }
  return null;
};

export const checkDemotion = (
  from: Scope,
  to: Scope,
  users: ScopeUser[],
  targetFamilyTypeId: string | null
): string | null => {
  if (to.kind === 'plugin' || from.kind === 'plugin') {
    return 'Plugin items are managed by their plugin';
  }
  if (!isNarrower(from, to)) return 'The new scope must be narrower than the current one';
  if (from.kind === 'entity_type' && to.kind === 'family' && targetFamilyTypeId !== from.id) {
    return 'The family must belong to the entity type of the item';
  }
  if (isUsedOutside(to, users)) {
    return 'The item is used outside the new scope';
  }
  return null;
};
