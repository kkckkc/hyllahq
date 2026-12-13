/**
 * Seeds a throwaway catalog and checks response times against the targets in `targets.ts`.
 *
 *   pnpm load-test [--records 100000] [--driver sqlite|postgres] [--database-url <url>]
 *     [--iterations 20] [--only <text>] [--report <file>]
 *
 * PostgreSQL needs a role that may create databases; the test creates its own and drops it
 * afterwards. Exits with 1 when a target is missed.
 */
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import type { DbConfig } from '../../config';
import {
  createPostgresDatabase,
  dropPostgresDatabase,
  withDatabaseName
} from '../../db/contract-tests/postgresTemplate';
import { createDatabase } from '../../db/factory';
import { configureLogger } from '../../utils/logger';
import { createBulkWriter } from './bulkInsert';
import { createClient, measure, measureConcurrent, measureJobs, scenariosOf } from './scenarios';
import { seedCatalog } from './seed';
import { describeResult, meetsTarget, type Result } from './targets';

const { values: args } = parseArgs({
  // pnpm passes the `--` that separates its own arguments on
  args: process.argv.slice(2).filter(argument => argument !== '--'),
  options: {
    records: { type: 'string', default: '100000' },
    driver: { type: 'string', default: 'sqlite' },
    'database-url': { type: 'string' },
    iterations: { type: 'string', default: '20' },
    only: { type: 'string' },
    report: { type: 'string' }
  }
});
const positive = (name: string, value: string) => {
  const number = Number(value);
  if (!Number.isInteger(number) || number < 1) throw new Error(`--${name} must be a whole number`);
  return number;
};
const records = positive('records', args.records);
const iterations = positive('iterations', args.iterations);
// The viewer sees every fifth product, and the scenarios pick among those
if (records < 100) throw new Error('--records must be at least 100');
const { driver, only } = args;

const createTarget = async (): Promise<{ config: DbConfig; drop: () => Promise<unknown> }> => {
  if (driver === 'sqlite') {
    const directory = await mkdtemp(join(tmpdir(), 'hyllahq-load-'));
    return {
      config: { driver, path: join(directory, 'load.db') },
      drop: () => rm(directory, { recursive: true, force: true })
    };
  }
  if (driver !== 'postgres') throw new Error('--driver must be sqlite or postgres');
  const url = args['database-url'];
  if (!url) throw new Error('--database-url is required for postgres');
  const name = `hh_load_${randomUUID().replaceAll('-', '')}`;
  await createPostgresDatabase(url, name);
  return {
    config: { driver, url: withDatabaseName(url, name) },
    drop: () => dropPostgresDatabase(url, name)
  };
};

// A line per request would drown the report and count against the times
configureLogger({ level: 'warn' });

const { config, drop } = await createTarget();
const results: Result[] = [];
try {
  let db = await createDatabase(config);
  const writer = createBulkWriter(config);
  console.log(`Seeding ${records} products into ${driver}…`);
  const started = performance.now();
  const seconds = () => Math.round((performance.now() - started) / 1000);
  const catalog = await seedCatalog(db, writer, {
    records,
    onProgress: products => console.log(`  ${products} of ${records} products, ${seconds()} s`)
  });
  await writer.close();
  console.log(`Seeded in ${seconds()} s\n`);

  // Measured as a restarted server would find it
  await db.core.close();
  db = await createDatabase(config);
  const client = await createClient(db);
  const scenarios = scenariosOf(client, catalog).filter(({ name }) => name.includes(only ?? ''));

  const report = (result: Result) => {
    results.push(result);
    console.log(describeResult(result));
  };
  for (const scenario of scenarios) {
    for (const user of scenario.users) report(await measure(scenario, user, iterations));
  }
  let concurrent: Awaited<ReturnType<typeof measureConcurrent>> | undefined;
  if (only === undefined) {
    concurrent = await measureConcurrent(scenarios, iterations);
    console.log(
      `\n${concurrent.readers} readers at once: p50 ${Math.round(concurrent.p50)} ms, ` +
        `p95 ${Math.round(concurrent.p95)} ms, ${concurrent.perSecond.toFixed(1)} requests/s\n`
    );
    for (const result of await measureJobs(db, client, catalog)) report(result);
  }
  await db.core.close();

  const file = resolve(args.report ?? `load-test-${driver}-${records}.json`);
  await writeFile(
    file,
    `${JSON.stringify(
      {
        driver,
        records,
        node: process.version,
        results: results.map(result => ({ ...result, ok: meetsTarget(result) })),
        concurrent
      },
      null,
      2
    )}\n`
  );
  console.log(`\nReport written to ${file}`);
} finally {
  await drop();
}

const missed = results.filter(result => !meetsTarget(result)).length;
console.log(missed === 0 ? 'All targets met' : `${missed} of ${results.length} targets missed`);
process.exit(missed === 0 ? 0 : 1);
