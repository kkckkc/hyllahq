import { AsyncLocalStorage } from 'node:async_hooks';

/** The rebuilds that go through every record of a workspace. */
export type Refresh = 'completeness' | 'projections' | 'smart_categories';

const deferred = new AsyncLocalStorage<Set<Refresh>>();

/** Whether the rebuild is left to whoever collects it; notes that it is wanted if so. */
export const isDeferred = (refresh: Refresh) => {
  const wanted = deferred.getStore();
  wanted?.add(refresh);
  return wanted !== undefined;
};

/**
 * Runs the work without the rebuilds of a whole workspace it asks for, and returns which those
 * were, so that many changes cost one rebuild.
 */
export const deferRefreshes = async <T>(work: () => Promise<T>) => {
  const wanted = new Set<Refresh>();
  const result = await deferred.run(wanted, work);
  return { result, wanted };
};
