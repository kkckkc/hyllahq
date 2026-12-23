import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { loadAmazonSandboxConfig, loadDbConfig, loadServerConfig } from '../config';
import { createDatabase } from '../db/factory';
import {
  checkSandbox,
  previewAmazonTarget,
  SANDBOX_MARKETPLACE
} from '../domain/deliveries/amazon/amazonVerification';
import { createSpApiClient, type SpApiExchange } from '../domain/deliveries/amazon/spApiClient';

const USAGE = `Usage:
  pnpm amazon:verify sandbox [--record <dir>]
  pnpm amazon:verify preview --target <id> [--sku <sku>] [--limit <number>] [--record <dir>]`;

const verifySandbox = async (onResponse: (exchange: SpApiExchange) => void) => {
  const { clientId, clientSecret, refreshToken } = loadAmazonSandboxConfig(process.env);
  const checks = await checkSandbox(
    createSpApiClient({
      settings: { marketplace_id: SANDBOX_MARKETPLACE, seller_id: 'SELLER', client_id: clientId },
      secret: JSON.stringify({ client_secret: clientSecret, refresh_token: refreshToken }),
      sandbox: true,
      onResponse
    })
  );
  for (const { name, error } of checks) {
    console.log(error === null ? `PASS  ${name}` : `FAIL  ${name}\n      ${error}`);
  }
  if (checks.some(check => check.error !== null)) process.exitCode = 1;
};

/** Lists what Amazon says about the listings of a target; being invalid is a finding, no failure. */
const preview = async (
  options: { targetId: string; sku?: string | undefined; limit: number },
  onResponse: (exchange: SpApiExchange) => void
) => {
  const config = loadServerConfig(process.env);
  const db = await createDatabase(loadDbConfig(process.env));
  try {
    const { rejections, total, previews } = await previewAmazonTarget(db, config, {
      ...options,
      onResponse
    });
    for (const { entity_id, field, reason } of rejections) {
      console.log(`HELD BACK  ${entity_id}  ${field}: ${JSON.stringify(reason)}`);
    }
    for (const { sku, parentSku, productType, valid, asin, issues } of previews) {
      const parent = parentSku === null ? '' : `, variant of ${parentSku}`;
      console.log(
        `${valid ? 'VALID' : 'INVALID'}  ${sku}  (${productType}${parent})  ${asin ?? 'no ASIN'}`
      );
      for (const { severity, code, attributes, message } of issues) {
        console.log(`  ${severity} ${code} [${attributes.join(', ')}] ${message}`);
      }
    }
    console.log(`Previewed ${previews.length} of ${total} listings; nothing was listed on Amazon.`);
  } finally {
    await db.core.close();
  }
};

/** Checks the Amazon connector against Amazon itself, without changing any listing. */
const main = async () => {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      target: { type: 'string' },
      sku: { type: 'string' },
      limit: { type: 'string', default: '20' },
      record: { type: 'string' }
    }
  });
  const [command] = positionals;
  const limit = Number(values.limit);
  const exchanges: SpApiExchange[] = [];
  const onResponse = (exchange: SpApiExchange) => void exchanges.push(exchange);
  try {
    if (command === 'sandbox') await verifySandbox(onResponse);
    else if (command === 'preview' && values.target && Number.isInteger(limit) && limit > 0) {
      await preview({ targetId: values.target, sku: values.sku, limit }, onResponse);
    } else throw new Error(USAGE);
  } finally {
    if (values.record !== undefined && exchanges.length > 0) {
      const directory = resolve(values.record);
      await mkdir(directory, { recursive: true });
      const file = resolve(directory, `amazon-${command}-${Date.now()}.json`);
      await writeFile(file, JSON.stringify(exchanges, null, 2));
      console.log(`Recorded ${exchanges.length} answers in ${file}`);
    }
  }
};

main().catch(error => {
  console.error('Verifying Amazon failed:', error instanceof Error ? error.message : error);
  process.exit(1);
});
