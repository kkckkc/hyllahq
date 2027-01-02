import { randomUUID } from 'node:crypto';
import { DEFAULT_ASSETS_FOLDER } from '@hyllahq/api-types/deliveriesContract';
import type { PublicationOptions, ReleaseSelection } from '@hyllahq/api-types/releasesContract';
import type { DatabaseAdapter } from '../../db/database';
import type { UserDbResult } from '../auth/db/authDatabase';
import type { DeliveryTargetDb } from '../deliveries/db/deliveriesDatabase';
import { createDeliveryJob } from '../deliveries/deliveryJob';
import type { DeliveryEnvironment } from '../deliveries/deliverySending';
import type { AnyJobDefinition } from '../jobs/jobDefinition';
import { createPublicationJob } from './publicationJob';
import { cancelRelease, changeRelease, type Command, confirmRelease } from './releaseCommands';
import { planParts } from './releaseParts';
import { newPlan, saveRelease } from './releaseStore';

const DAY = 24 * 60 * 60 * 1000;
/** More than the steps the demo releases take, so that one that never ends is noticed. */
const MAX_RUNS = 100;

const demoTargets = [
  { channel_code: 'web', name: 'Web shop, English', locale: 'en' },
  { channel_code: 'web', name: 'Web shop, Swedish', locale: 'sv-SE' },
  { channel_code: 'print', name: 'Print catalogue file', locale: 'en' }
];

/** Does the jobs of releases that are due, as no job server runs while the demo data is made. */
const runJobs = async (db: DatabaseAdapter, definitions: readonly AnyJobDefinition[]) => {
  for (let count = 0; count < MAX_RUNS; count++) {
    // A release looks at its deliveries again a little later
    const now = new Date(Date.now() + 10_000);
    const leaseToken = randomUUID();
    const run = await db.core.transaction(tx =>
      tx.jobs.claimRun({
        jobTypes: definitions.map(({ type }) => type),
        workerId: 'demo-releases',
        leaseToken,
        now,
        leaseExpiresAt: new Date(now.getTime() + 60 * 60 * 1000)
      })
    );
    if (run === null) return;
    const definition = definitions.find(({ type }) => type === run.job_type)!;
    let checkpoint: unknown = null;
    const result = await definition.handler({
      runId: run.id,
      payload: definition.payloadSchema.parse(run.payload),
      attempt: run.attempt_count,
      signal: new AbortController().signal,
      workspaceId: run.workspace_id,
      createdBy: run.created_by,
      get checkpoint() {
        return checkpoint;
      },
      commitChunk: work =>
        db.core.transaction(async tx => {
          const { errors = [], ...chunk } = await work(tx);
          await tx.jobs.saveProgress(
            run.id,
            leaseToken,
            now,
            { changed: 0, failed: 0, unchanged: 0, proposed: 0, ...chunk },
            errors
          );
          checkpoint = chunk.checkpoint;
        })
    });
    await db.core.transaction(tx =>
      tx.jobs.settleRun(run.id, leaseToken, now, { status: 'succeeded', result: result ?? null })
    );
  }
  throw new Error('The demo releases did not finish');
};

/**
 * Adds targets that follow releases, and releases that have come differently far: published,
 * cancelled, scheduled and ready to confirm. They go through the same steps as those people make.
 * Run last, as they hold the records as they are then. Does nothing when there are releases.
 */
export const seedDemoReleases = async (
  db: DatabaseAdapter,
  env: DeliveryEnvironment,
  user: UserDbResult,
  workspace = 'default'
) => {
  const type = (await db.entities.listEntityTypes(workspace)).find(
    ({ code }) => code === 'product'
  );
  const existing = await db.releases.listReleases(workspace, { limit: 1, offset: 0 });
  if (type === undefined || existing.length > 0) return { targets: 0, releases: 0 };
  const now = new Date();
  const targets = demoTargets.map(
    (target): DeliveryTargetDb => ({
      ...target,
      id: randomUUID(),
      workspace_id: workspace,
      method: 'file',
      format: 'json',
      follows: 'releases',
      send: 'everything',
      config: {},
      validation_rules: [],
      output_template: null,
      assets: 'none',
      assets_folder: DEFAULT_ASSETS_FOLDER,
      gdsn: null,
      amazon: null,
      merchant: null,
      fast_path: null,
      secret_encrypted: null,
      enabled: true,
      owner_user_id: user.id,
      reach: null,
      created_at: now,
      updated_at: now
    })
  );
  await db.core.transaction(async tx => {
    for (const target of targets) await tx.deliveries.createTarget(target);
  });
  const [english, swedish, print] = targets.map(({ id }) => id) as [string, string, string];

  const products = (
    await db.entities.listEntities(workspace, { entity_type_id: type.id, status: 'active' })
  )
    .filter(({ parent_id }) => parent_id === null)
    .map(({ id }) => id);
  const some = (from: number, to: number): ReleaseSelection => ({
    entity_type_id: type.id,
    ids: products.slice(from, to)
  });
  const everything: ReleaseSelection = {
    entity_type_id: type.id,
    record_filter: { match: 'all', conditions: [] }
  };
  const inTwoWeeks = new Date(now.getTime() + 14 * DAY);
  inTwoWeeks.setUTCHours(8, 0, 0, 0);

  const event = { context: { user } };
  const releases: {
    name: string;
    selection: ReleaseSelection;
    targets: string[];
    timing?: PublicationOptions['timing'];
    command?: Command;
  }[] = [
    {
      name: 'Autumn assortment',
      selection: some(0, 40),
      targets: [english, print],
      command: confirmRelease(event)
    },
    {
      name: 'Winter collection',
      selection: some(25, 60),
      targets: [english, swedish, print],
      command: confirmRelease(event)
    },
    {
      name: 'Clearance',
      selection: some(60, 65),
      targets: [english],
      command: cancelRelease
    },
    {
      name: 'Spring launch',
      selection: some(50, 85),
      targets: [english, swedish],
      timing: { mode: 'scheduled', at: inTwoWeeks.toISOString() },
      command: confirmRelease(event)
    },
    { name: 'Full range', selection: everything, targets: [english, swedish, print] }
  ];

  const jobs = [createPublicationJob(db, env), createDeliveryJob(db, env)];
  for (const { name, selection, targets: chosen, timing, command } of releases) {
    const options: PublicationOptions = {
      timing: timing ?? { mode: 'now' },
      targets: chosen,
      exclusions: [],
      action: 'send',
      send: 'everything',
      first_release: 'selection'
    };
    const planned = planParts(options, targets);
    if (typeof planned === 'string') throw new Error(planned);
    const id = randomUUID();
    await db.core.transaction(async tx => {
      const created_at = new Date();
      await tx.releases.createRelease({
        id,
        workspace_id: workspace,
        name,
        selection,
        created_by: user.id,
        token_id: null,
        created_at
      });
      const parts = planned.map(part => ({ ...part, id: randomUUID() }));
      await saveRelease(
        tx,
        { id, workspace_id: workspace, revision: 0 },
        {
          due: created_at,
          added: parts,
          parts: parts.map(part => ({
            id: part.id,
            update: { data: newPlan(part.options, type.id) }
          }))
        }
      );
    });
    await runJobs(db, jobs);
    if (command === undefined) continue;
    const { revision } = (await db.releases.getRelease(workspace, id))!;
    await changeRelease(db, { workspace, id, revision }, command);
    await runJobs(db, jobs);
  }
  return { targets: targets.length, releases: releases.length };
};
