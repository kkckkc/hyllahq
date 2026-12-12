/**
 * The object to spy on to intercept a repository method, also inside transactions: PostgreSQL
 * creates new repository instances for each transaction, so a spy on `db.<area>` misses them.
 */
export const repositoryPrototype = <T extends object>(repository: T) =>
  Object.getPrototypeOf(repository) as T;
