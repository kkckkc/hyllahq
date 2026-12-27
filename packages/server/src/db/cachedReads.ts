import type { DatabaseAdapter } from './database';

/** Which reads to keep the answers of, by repository. */
type Reads = { [A in keyof DatabaseAdapter]?: readonly (keyof DatabaseAdapter[A])[] };

/** The reads of the data model that writing a value asks for again and again. */
export const MODEL_READS = {
  attributes: ['getAttribute', 'listAttributes', 'listGroups', 'listMemberships'],
  entities: [
    'listEntityTypeGroups',
    'listFamilyGroups',
    'listHiddenAttributes',
    'listFamilyHiddenAttributes',
    'listFamilies'
  ],
  locales: ['getLocale', 'getChannel', 'listLocales', 'listChannels'],
  assetDelivery: ['listChannelConfigs'],
  assetLinks: ['listRoles'],
  requirements: ['listRequirements'],
  rules: ['listRules']
} as const satisfies Reads;

/** A record itself, which writing its values leaves as it is. */
export const RECORD_READS = { entities: ['getEntity'] } as const satisfies Reads;

/**
 * The adapter with each of the reads done once and its answer kept, also in the savepoints below
 * it. Only for work that leaves what is read alone, such as writing values: nothing drops what is
 * kept. Callers must not change what they are given.
 */
export const withCachedReads = (
  db: DatabaseAdapter,
  reads: Reads,
  answers = new Map<string, Promise<unknown>>()
): DatabaseAdapter => {
  const cached = (area: keyof Reads) => {
    const kept: readonly PropertyKey[] = reads[area]!;
    return new Proxy(db[area] as object, {
      get: (repository, property) => {
        const member = Reflect.get(repository, property) as unknown;
        if (typeof member !== 'function') return member;
        if (!kept.includes(property)) return member.bind(repository);
        return (...args: unknown[]) => {
          const key = JSON.stringify([area, property, ...args]);
          let answer = answers.get(key);
          if (!answer) {
            answer = member.apply(repository, args) as Promise<unknown>;
            answers.set(key, answer);
            answer.catch(() => answers.delete(key));
          }
          return answer;
        };
      }
    });
  };

  return {
    ...db,
    ...Object.fromEntries((Object.keys(reads) as (keyof Reads)[]).map(a => [a, cached(a)])),
    core: {
      ...db.core,
      savepoint: callback =>
        db.core.savepoint(savepoint => callback(withCachedReads(savepoint, reads, answers))),
      transaction: callback =>
        db.core.transaction(tx => callback(withCachedReads(tx, reads, answers)))
    }
  };
};
