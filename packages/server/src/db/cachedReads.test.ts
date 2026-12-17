import { describe, expect, it, vi } from 'vitest';
import { MODEL_READS, withCachedReads } from './cachedReads';
import type { DatabaseAdapter } from './database';

const adapter = () => {
  const getAttribute = vi.fn(async (_workspace: string, id: string) => ({ id }));
  const createAttribute = vi.fn(async () => {});
  const db = {
    attributes: { getAttribute, createAttribute },
    entities: {},
    locales: {},
    assetDelivery: {},
    assetLinks: {},
    requirements: {},
    rules: {},
    core: {
      savepoint: <T>(callback: (on: DatabaseAdapter) => Promise<T>) => callback(db),
      transaction: <T>(callback: (on: DatabaseAdapter) => Promise<T>) => callback(db)
    }
  } as unknown as DatabaseAdapter;
  return { db, getAttribute, createAttribute };
};

describe('withCachedReads', () => {
  it('reads each thing once, also from a savepoint', async () => {
    const { db, getAttribute } = adapter();
    const cached = withCachedReads(db, MODEL_READS);

    expect(await cached.attributes.getAttribute('default', 'a')).toEqual({ id: 'a' });
    await cached.core.savepoint(async savepoint => {
      expect(await savepoint.attributes.getAttribute('default', 'a')).toEqual({ id: 'a' });
      expect(await savepoint.attributes.getAttribute('default', 'b')).toEqual({ id: 'b' });
    });

    expect(getAttribute.mock.calls).toEqual([
      ['default', 'a'],
      ['default', 'b']
    ]);
  });

  it('passes everything else through', async () => {
    const { db, createAttribute } = adapter();
    const cached = withCachedReads(db, MODEL_READS);

    await cached.attributes.createAttribute({} as never);
    await cached.attributes.createAttribute({} as never);

    expect(createAttribute).toHaveBeenCalledTimes(2);
  });

  it('reads again after a read failed', async () => {
    const { db, getAttribute } = adapter();
    getAttribute.mockRejectedValueOnce(new Error('lost'));
    const cached = withCachedReads(db, MODEL_READS);

    await expect(cached.attributes.getAttribute('default', 'a')).rejects.toThrow('lost');
    expect(await cached.attributes.getAttribute('default', 'a')).toEqual({ id: 'a' });
  });
});
