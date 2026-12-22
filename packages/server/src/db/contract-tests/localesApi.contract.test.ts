import postgres from 'postgres';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { reachCheckpoint, signIn } from './apiRequests';
import { databases } from './databases';

const base = '/api/workspaces/default/locales';

for (const { driver, create, skip } of databases) {
  describe.skipIf(skip)(`concurrent locale PATCH requests (${driver})`, () => {
    let fixture: Awaited<ReturnType<typeof create>>;
    let call: Awaited<ReturnType<typeof signIn>>;

    beforeEach(async () => {
      fixture = await create();
      call = await signIn(fixture.db);
      for (const code of ['en', 'sv-SE']) {
        const created = await call('POST', base, { code, label: code, fallback_code: null });
        expect(created.status).toBe(201);
      }
    });

    afterEach(() => fixture?.dispose());

    /** On PostgreSQL the workspace's lock must be taken before the first write. */
    const expectLocked = async () => {
      if (!fixture.postgresConnection) return;
      const { url, schema } = fixture.postgresConnection;
      const sql = postgres(url, { max: 1, connection: schema ? { search_path: schema } : {} });
      try {
        const key = JSON.stringify(['hyllahq.locales', 'default']);
        const [row] = await sql`
          SELECT pg_try_advisory_xact_lock(hashtextextended(${key}, 0)) AS acquired
        `;
        expect(row?.['acquired']).toBe(false);
      } finally {
        await sql.end();
      }
    };

    /** Holds the first PATCH just before its write until the second has started its transaction. */
    const patchConcurrently = async (
      [firstCode, firstChanges]: [string, object],
      [secondCode, secondChanges]: [string, object]
    ) => {
      const { db } = fixture;
      const firstPaused = Promise.withResolvers<void>();
      const secondStarted = Promise.withResolvers<void>();
      const resumeFirst = Promise.withResolvers<void>();
      const transaction = db.core.transaction;
      let transactionsStarted = 0;
      db.core.transaction = callback => {
        transactionsStarted += 1;
        if (transactionsStarted === 2) secondStarted.resolve();
        if (transactionsStarted !== 1) return transaction(callback);

        return transaction(async tx => {
          const update = tx.locales.updateLocale;
          tx.locales.updateLocale = async (...args) => {
            firstPaused.resolve();
            await resumeFirst.promise;
            return update.apply(tx.locales, args);
          };
          try {
            return await callback(tx);
          } finally {
            tx.locales.updateLocale = update;
          }
        });
      };

      const first = call('PATCH', `${base}/${firstCode}`, firstChanges);
      const requests = [first];
      try {
        await reachCheckpoint(firstPaused.promise, first);
        await expectLocked();
        const second = call('PATCH', `${base}/${secondCode}`, secondChanges);
        requests.push(second);
        await reachCheckpoint(secondStarted.promise, second);
      } finally {
        resumeFirst.resolve();
        await Promise.allSettled(requests);
        db.core.transaction = transaction;
      }
      return (await Promise.all(requests)).map(response => response.status);
    };

    it('refuses the second of two fallbacks that would make a cycle', async () => {
      expect(
        await patchConcurrently(
          ['en', { fallback_code: 'sv-SE' }],
          ['sv-SE', { fallback_code: 'en' }]
        )
      ).toEqual([200, 400]);
      expect(await (await call('GET', base)).json()).toMatchObject([
        { code: 'en', fallback_code: 'sv-SE' },
        { code: 'sv-SE', fallback_code: null }
      ]);
    });

    it('preserves both edits when the patches change different fields', async () => {
      expect(
        await patchConcurrently(['en', { label: 'English' }], ['en', { review_translations: true }])
      ).toEqual([200, 200]);
      expect(await fixture.db.locales.getLocale('default', 'en')).toMatchObject({
        label: 'English',
        review_translations: true
      });
    });
  });
}
