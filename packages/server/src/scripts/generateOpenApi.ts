import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { generateOpenApiSpec } from '../utils/openApiSpec';

/** The checked-in copy of the OpenAPI document, at the root of the repository. */
const target = resolve(import.meta.dirname, '../../../../docs/openapi.json');

/** Writes docs/openapi.json from the contracts, or with --check fails when it is out of date. */
const main = async () => {
  const { values } = parseArgs({
    options: { check: { type: 'boolean', default: false } }
  });
  const content = `${JSON.stringify(await generateOpenApiSpec(), null, 2)}\n`;

  if (!values.check) {
    await writeFile(target, content);
    console.log(`Wrote ${target}`);
    return;
  }

  const current = await readFile(target, 'utf8').catch(() => undefined);
  if (current !== content) {
    console.error('docs/openapi.json is out of date; run pnpm openapi');
    process.exitCode = 1;
  }
};

await main();
