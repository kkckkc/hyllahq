import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { JobFileDb } from '../../domain/jobFiles/db/jobFilesDatabase';
import type { DatabaseAdapter } from '../database';
import { databases } from './databases';

const now = new Date('2026-01-01T12:00:00.000Z');

const newFile = (overrides: Partial<JobFileDb> = {}): JobFileDb => ({
  id: randomUUID(),
  workspace_id: 'ws',
  run_id: null,
  kind: 'import',
  name: 'products.csv',
  content_type: 'text/csv',
  size: 0,
  created_by: null,
  created_at: now,
  ...overrides
});

const bytes = (text: string) => new TextEncoder().encode(text);
const text = (data: Uint8Array | null) => (data === null ? null : new TextDecoder().decode(data));

for (const { driver, create, skip } of databases) {
  describe.skipIf(skip)(`job files repository (${driver})`, () => {
    let db: DatabaseAdapter;
    let dispose: () => Promise<void>;

    beforeEach(async () => {
      ({ db, dispose } = await create());
    });

    afterEach(() => dispose());

    const createRun = async () => {
      const id = randomUUID();
      await db.core.transaction(tx =>
        tx.jobs.createRun({
          id,
          schedule_id: null,
          job_type: 'test',
          payload: {},
          priority: 5,
          planned_at: now,
          created_at: now,
          max_attempts: 1,
          dedupe_key: null
        })
      );
      return id;
    };

    it('stores files in parts and keeps their size', async () => {
      const file = newFile();
      await db.core.transaction(async tx => {
        await tx.jobFiles.createFile(file);
        await tx.jobFiles.appendPart(file.id, 1, bytes('sku,name\n'));
        await tx.jobFiles.appendPart(file.id, 2, bytes('1,Ä\n'));
      });

      expect(await db.jobFiles.getFile('ws', file.id)).toEqual({
        ...file,
        size: 14
      });
      expect(await db.jobFiles.getFile('other', file.id)).toBeNull();
      expect(text(await db.jobFiles.readPart(file.id, 1))).toBe('sku,name\n');
      expect(text(await db.jobFiles.readPart(file.id, 2))).toBe('1,Ä\n');
      expect(await db.jobFiles.readPart(file.id, 3)).toBeNull();
    });

    it('gives a file to one run, and deletes it with the run', async () => {
      const file = newFile();
      await db.jobFiles.createFile(file);
      await db.jobFiles.appendPart(file.id, 1, bytes('x'));
      const runId = await createRun();
      const otherRun = await createRun();

      expect(await db.jobFiles.attachToRun(file.id, runId)).toBe(true);
      expect(await db.jobFiles.attachToRun(file.id, otherRun)).toBe(false);
      expect((await db.jobFiles.getRunFile(runId, 'import'))?.id).toBe(file.id);
      expect(await db.jobFiles.getRunFile(runId, 'export')).toBeNull();

      await db.core.transaction(tx => tx.jobs.requestCancel(runId, now));
      await db.core.transaction(tx =>
        tx.jobs.deleteFinishedRunsBefore(new Date(now.getTime() + 1))
      );
      expect(await db.jobFiles.getFile('ws', file.id)).toBeNull();
      expect(await db.jobFiles.readPart(file.id, 1)).toBeNull();
    });

    it('deletes old files no run took', async () => {
      const old = newFile();
      const recent = newFile({ created_at: new Date(now.getTime() + 10_000) });
      const taken = newFile();
      for (const file of [old, recent, taken]) await db.jobFiles.createFile(file);
      await db.jobFiles.attachToRun(taken.id, await createRun());

      expect(await db.jobFiles.deleteUnclaimedBefore(new Date(now.getTime() + 1))).toBe(1);
      expect(await db.jobFiles.getFile('ws', old.id)).toBeNull();
      expect(await db.jobFiles.getFile('ws', recent.id)).not.toBeNull();
      expect(await db.jobFiles.getFile('ws', taken.id)).not.toBeNull();
    });
  });
}
