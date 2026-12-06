import type { Scope } from '@hyllahq/api-types/attributesContract';

/** Names for the scope badge; ids are resolved by the caller, which knows the types and families. */
export const scopeLabel = (scope: Scope, names: Map<string, string> = new Map()) => {
  switch (scope.kind) {
    case 'global':
      return 'Global';
    case 'plugin':
      return `Plugin ${scope.id}`;
    case 'entity_type':
      return `Type ${names.get(scope.id) ?? scope.id}`;
    case 'family':
      return `Family ${names.get(scope.id) ?? scope.id}`;
  }
};

/** Local items are hidden from global views by default. */
export const isLocalScope = (scope: Scope) =>
  scope.kind === 'entity_type' || scope.kind === 'family';

/** The next wider scope an admin can promote a local item to, always global from the UI. */
export const canPromote = (scope: Scope) => isLocalScope(scope);
