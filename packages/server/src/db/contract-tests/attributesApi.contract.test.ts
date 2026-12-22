import postgres from 'postgres';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { reachCheckpoint, signIn } from './apiRequests';
import { databases } from './databases';

const base = '/api/workspaces/default/attributes';

for (const { driver, create, skip } of databases) {
  describe.skipIf(skip)(`concurrent attribute PATCH requests (${driver})`, () => {
    let fixture: Awaited<ReturnType<typeof create>>;

    beforeEach(async () => {
      fixture = await create();
    });

    afterEach(() => fixture?.dispose());

    it('preserves both edits when the patches change different fields', async () => {
      const { db, postgresConnection } = fixture;
      const call = await signIn(db);
      const created = await call('POST', base, {
        code: 'name',
        label: 'Name',
        type: 'text',
        config: {}
      });
      expect(created.status).toBe(201);
      const { id } = await created.json();
      const path = `${base}/${id}`;

      const firstPaused = Promise.withResolvers<void>();
      const secondStarted = Promise.withResolvers<void>();
      const resumeFirst = Promise.withResolvers<void>();
      const pauseFirst = async () => {
        firstPaused.resolve();
        await resumeFirst.promise;
      };
      const transaction = db.core.transaction;
      let transactionsStarted = 0;
      db.core.transaction = callback => {
        transactionsStarted += 1;
        if (transactionsStarted === 2) secondStarted.resolve();
        if (transactionsStarted !== 1) return transaction(callback);

        return transaction(async tx => {
          const update = tx.attributes.updateAttribute;
          tx.attributes.updateAttribute = async attribute => {
            await pauseFirst();
            return update.call(tx.attributes, attribute);
          };
          try {
            return await callback(tx);
          } finally {
            tx.attributes.updateAttribute = update;
          }
        });
      };

      const first = call('PATCH', path, { label: 'Product name' });
      const requests = [first];
      try {
        await reachCheckpoint(firstPaused.promise, first);
        // Before the first UPDATE, a competing lock must already fail on PostgreSQL.
        // Otherwise another PATCH could still read the old definition before either writes.
        if (postgresConnection) {
          const { url, schema } = postgresConnection;
          const sql = postgres(url, { max: 1, connection: schema ? { search_path: schema } : {} });
          try {
            await expect(sql`
              SELECT id FROM attribute WHERE workspace_id = 'default' AND id = ${id}
              FOR NO KEY UPDATE NOWAIT
            `).rejects.toMatchObject({ code: '55P03' });
          } finally {
            await sql.end();
          }
        }
        const second = call('PATCH', path, { description: 'Name displayed in the catalog' });
        requests.push(second);
        await reachCheckpoint(secondStarted.promise, second);
      } finally {
        resumeFirst.resolve();
        await Promise.allSettled(requests);
        db.core.transaction = transaction;
      }

      const responses = await Promise.all(requests);
      expect(responses.map(response => response.status)).toEqual([200, 200]);
      const saved = await call('GET', path);
      expect(saved.status).toBe(200);
      expect(await saved.json()).toMatchObject({
        label: 'Product name',
        description: 'Name displayed in the catalog'
      });
    });
  });
}
