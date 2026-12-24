import { createTestDatabase } from '@hyllahq/server/db/contract-tests/createTestDatabase';
import type { DatabaseAdapter } from '@hyllahq/server/db/database';
import {
  anomalyScanSchedule,
  createAnomalyScanJob
} from '@hyllahq/server/domain/anomalies/anomalyJob';
import { enqueueJob } from '@hyllahq/server/domain/jobs/enqueueJob';
import { ensureSystemSchedules, triggerSchedule } from '@hyllahq/server/domain/jobs/scheduling';
import { randomUUID } from 'node:crypto';
import { loadServerConfig } from '@hyllahq/server/config';
import type { ModelRequest } from '@hyllahq/server/domain/ai/aiModel';
import { createAnomalyAiJob } from '@hyllahq/server/domain/anomalies/anomalyAiJob';
import { setValue } from '@hyllahq/server/domain/values/valueService';
import { createMemoryStorage } from '@hyllahq/server/storage/memoryStorage';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createJobServer } from './worker';

const config = loadServerConfig({
  JWT_SECRET: 'x'.repeat(32),
  OPENAI_API_KEY: 'installation-key'
});
const now = new Date();

let db: DatabaseAdapter;
let asked: ModelRequest[];
let answer: (request: ModelRequest) => string;

const dependencies = {
  config: config.ai,
  model: async (request: ModelRequest) => {
    asked.push(request);
    return answer(request);
  },
  storage: createMemoryStorage()
};

const runJobs = async () => {
  const server = createJobServer({
    db,
    definitions: [createAnomalyScanJob(db, dependencies), createAnomalyAiJob(db, dependencies)],
    id: 'worker',
    name: 'Worker',
    maxConcurrency: 1,
    pollIntervalMs: 5,
    leaseDurationMs: 60_000,
    heartbeatIntervalMs: 1_000,
    pingIntervalMs: 60_000,
    jobTimeoutMs: 60_000,
    shutdownTimeoutMs: 1_000
  });
  await server.poll();
  await server.idle();
};

beforeEach(async () => {
  db = await createTestDatabase();
  asked = [];
  answer = () => '{"contradictions": []}';
});

afterEach(() => db.core.close());

describe('anomaly scan job', () => {
  it('scans every workspace on schedule', async () => {
    await ensureSystemSchedules(db, [anomalyScanSchedule]);
    const schedule = await db.jobs.getScheduleByName(anomalyScanSchedule.name);
    const run = await triggerSchedule(db, schedule!.id);
    await runJobs();
    expect(await db.jobs.getRun(run!.id)).toMatchObject({ status: 'succeeded' });
    expect((await db.anomalies.getScan('default'))?.scanned_at).toBeInstanceOf(Date);
  });

  it('scans the workspace of a requested run', async () => {
    const run = await enqueueJob(
      db,
      createAnomalyScanJob(db, dependencies),
      {},
      { workspaceId: 'default' }
    );
    await runJobs();
    expect(await db.jobs.getRun(run.id)).toMatchObject({ status: 'succeeded' });
    expect((await db.anomalies.getScan('default'))?.scanned_at).toBeInstanceOf(Date);
  });
});

describe('AI check', () => {
  let description: string;
  let material: string;
  let shirts: string[];

  const put = (entityId: string, attributeId: string, value: string) =>
    setValue(db, { workspaceId: 'default' }, { entityId, attributeId, source: 'ui' }, value);

  const configure = (anomaly_check: boolean, anomaly_check_max_records = 200) =>
    db.ai.saveConfig({
      workspace_id: 'default',
      enabled: true,
      provider: 'openai',
      api_key_enc: null,
      base_url: null,
      model: 'model-1',
      temperature: null,
      system_prompt: null,
      anomaly_check,
      anomaly_check_max_records,
      updated_at: now
    });

  /** Scans, and lets the check that follows run. */
  const scan = async () => {
    await enqueueJob(db, createAnomalyScanJob(db, dependencies), {}, { workspaceId: 'default' });
    await runJobs();
    await runJobs();
    const run = (await db.anomalies.getScan('default'))?.run_id;
    return run ? db.jobs.getRun(run) : null;
  };

  const recordsAsked = () =>
    asked.reduce((sum, { prompt }) => sum + (prompt.match(/^Record \d+:$/gm)?.length ?? 0), 0);

  const found = () => db.anomalies.list('default', { dismissed: false, kind: 'semantic_mismatch' });

  /** Finds that a polyester shirt is described as cotton, as a model would. */
  const contradict = ({ prompt }: ModelRequest) => {
    const contradictions = prompt
      .split(/^Record \d+:$/m)
      .slice(1)
      .flatMap(record => {
        const values = record
          .trim()
          .split('\n')
          .map(line => JSON.parse(line) as { number: number; attribute: string; value: string });
        const described = values.find(
          ({ attribute, value }) => attribute === 'description' && value.includes('cotton')
        );
        return values
          .filter(({ attribute, value }) => attribute === 'material' && value === 'Polyester')
          .map(({ number }) => ({
            value: number,
            related: described?.number,
            reason: 'Described as cotton',
            confidence: 0.95,
            fix: 'Cotton'
          }));
      });
    return JSON.stringify({ contradictions });
  };

  beforeEach(async () => {
    const typeId = randomUUID();
    const familyId = randomUUID();
    const group = randomUUID();
    const shared = { workspace_id: 'default', created_at: now, updated_at: now };
    await db.entities.createEntityType({
      ...shared,
      id: typeId,
      code: 'product',
      label: 'Product',
      plugin: null,
      sort_order: 0
    });
    await db.entities.createFamily({
      ...shared,
      id: familyId,
      entity_type_id: typeId,
      code: 'default',
      label: 'Default',
      is_default: true,
      sort_order: 0
    });
    await db.attributes.createGroup({
      ...shared,
      id: group,
      code: 'all',
      label: 'All',
      scope_kind: 'global',
      scope_id: null,
      sort_order: 0,
      sources: null
    });
    await db.entities.setEntityTypeGroups('default', typeId, [group]);
    const attribute = async (code: string) => {
      const id = randomUUID();
      await db.attributes.createAttribute({
        ...shared,
        id,
        code,
        label: code,
        description: '',
        type: 'text',
        config: {},
        scope_kind: 'global',
        scope_id: null,
        localizable: false,
        scopable: false,
        key_attribute: false,
        overridable: true,
        sources: null,
        sort_order: 0,
        archived: false
      });
      await db.attributes.setAttributeGroups('default', id, [group]);
      return id;
    };
    description = await attribute('description');
    material = await attribute('material');
    shirts = [];
    for (let index = 0; index < 7; index++) {
      const id = randomUUID();
      await db.entities.createEntity({
        ...shared,
        id,
        entity_type_id: typeId,
        family_id: familyId,
        parent_id: null,
        variant_definition_id: null,
        axis_key: null,
        status: 'draft'
      });
      shirts.push(id);
      await put(id, description, `Shirt ${index} of soft cotton`);
      await put(id, material, index === 0 ? 'Polyester' : 'Cotton');
    }
  });

  it('asks nothing unless the workspace wants it', async () => {
    await scan();
    await configure(false);
    await scan();
    expect(asked).toEqual([]);
  });

  it('finds a contradiction with its fix, and checks only what changes after that', async () => {
    await configure(true);
    answer = contradict;
    expect(await scan()).toMatchObject({ job_type: 'anomalies.ai_check', status: 'succeeded' });
    expect(asked).toHaveLength(2);
    expect(await found()).toMatchObject([
      {
        entity_id: shirts[0],
        attribute_id: material,
        related_attribute_id: description,
        detail: { reason: 'Described as cotton', model: 'model-1', fix: { value: 'Cotton' } }
      }
    ]);

    asked = [];
    await scan();
    expect(asked).toEqual([]);
    expect(await found()).toHaveLength(1);

    // Correcting the other side settles it too
    await put(shirts[0]!, description, 'Shirt of polyester');
    expect(await found()).toEqual([]);
    await scan();
    expect(recordsAsked()).toBe(1);
    expect(await found()).toEqual([]);
  });

  it('checks no more than the limit in each scan', async () => {
    await configure(true, 3);
    await scan();
    expect(recordsAsked()).toBe(3);
    expect((await db.anomalies.getScan('default'))?.ai_waiting).toBe(4);
    await scan();
    await scan();
    expect(recordsAsked()).toBe(7);
    expect((await db.anomalies.getScan('default'))?.ai_waiting).toBe(0);
  });

  it('counts what a retried run already used', async () => {
    await configure(true, 3);
    const committed: unknown[] = [];
    await createAnomalyAiJob(db, dependencies).handler({
      runId: 'run',
      payload: {},
      attempt: 2,
      signal: new AbortController().signal,
      workspaceId: 'default',
      createdBy: null,
      checkpoint: { used: 2 },
      commitChunk: async work =>
        db.core.transaction(async tx => {
          committed.push((await work(tx)).checkpoint);
        })
    });
    expect(recordsAsked()).toBe(1);
    expect(committed).toEqual([{ used: 2 }, { used: 3 }]);
  });

  it('leaves records for the next scan when the model cannot be asked', async () => {
    await configure(true);
    answer = () => {
      throw new Error('Down');
    };
    // Two calls fail, too few to give up
    expect(await scan()).toMatchObject({ status: 'succeeded' });
    expect((await db.anomalies.getScan('default'))?.ai_waiting).toBe(7);
    answer = () => 'I would rather not';
    asked = [];
    await scan();
    expect(recordsAsked()).toBe(7);
    // An answer that cannot be read is not paid for again
    asked = [];
    await scan();
    expect(asked).toEqual([]);
  });

  it('drops what it found about a value that changed meanwhile', async () => {
    await configure(true);
    let changed = false;
    const model = async (request: ModelRequest) => {
      if (!changed) {
        changed = true;
        await put(shirts[0]!, material, 'Wool');
      }
      return contradict(request);
    };
    await createAnomalyAiJob(db, { ...dependencies, model }).handler({
      runId: 'run',
      payload: {},
      attempt: 1,
      signal: new AbortController().signal,
      workspaceId: 'default',
      createdBy: null,
      checkpoint: null,
      commitChunk: async work => db.core.transaction(async tx => void (await work(tx)))
    });
    expect(await found()).toEqual([]);
    expect((await db.anomalies.getScan('default'))?.ai_waiting).toBe(1);
  });
});
