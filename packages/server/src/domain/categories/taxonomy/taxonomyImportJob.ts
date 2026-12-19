import { taxonomySourceSchema } from '@hyllahq/api-types/taxonomiesContract';
import { z } from 'zod';
import type { DatabaseAdapter } from '../../../db/database';
import { fetchFile, FetchError } from '../../../utils/safeFetch';
import type { JobDefinition } from '../../jobs/jobDefinition';
import { PermanentJobError } from '../../jobs/jobRetry';
import { readFileBytes } from '../../transfers/transferSupport';
import { importTaxonomy } from './importTaxonomy';
import { TaxonomyFileError } from './parsedTaxonomy';
import { readTaxonomy } from './readTaxonomy';

export const TAXONOMY_IMPORT_JOB_TYPE = 'taxonomy.import';

/** Google's product taxonomy. Its ids are the same in every language. */
export const GOOGLE_TAXONOMY_URL =
  'https://www.google.com/basepages/producttype/taxonomy-with-ids.en-US.txt';

/** Google's file is well below this. */
const MAX_FETCHED_BYTES = 10 * 1024 * 1024;

const payloadSchema = z.object({
  source: taxonomySourceSchema,
  tree: z.string(),
  label: z.string(),
  /** The uploaded file; null to fetch Google's. */
  file_id: z.string().nullable(),
  language: z.string().nullable().default(null),
  retire_old_ids_on: z.string().nullable()
});
export type TaxonomyImportPayload = z.infer<typeof payloadSchema>;

export const fetchGoogleTaxonomy = async (signal: AbortSignal) => {
  const { body } = await fetchFile(GOOGLE_TAXONOMY_URL, {
    allowPrivateNetworks: false,
    timeoutMs: 60_000,
    signal
  });
  const parts: Uint8Array[] = [];
  let size = 0;
  for await (const part of body) {
    size += part.byteLength;
    if (size > MAX_FETCHED_BYTES) throw new FetchError('The file is unexpectedly large');
    parts.push(part);
  }
  return Buffer.concat(parts);
};

export const createTaxonomyImportJob = (
  db: DatabaseAdapter,
  fetchGoogle: (signal: AbortSignal) => Promise<Uint8Array> = fetchGoogleTaxonomy
): JobDefinition<TaxonomyImportPayload> => ({
  type: TAXONOMY_IMPORT_JOB_TYPE,
  payloadSchema,
  handler: async context => {
    const { workspaceId, createdBy, payload } = context;
    if (workspaceId === null || createdBy === null) {
      throw new PermanentJobError('An import needs a workspace and a user');
    }
    const done = context.checkpoint as Record<string, unknown> | null;
    if (done !== null) return done;

    const bytes =
      payload.file_id === null
        ? await fetchGoogle(context.signal)
        : await readFileBytes(db, payload.file_id);
    let taxonomy: ReturnType<typeof readTaxonomy>;
    try {
      taxonomy = readTaxonomy(payload.source, bytes, payload.language ?? undefined);
    } catch (error) {
      if (error instanceof TaxonomyFileError) throw new PermanentJobError(error.message);
      throw error;
    }

    await context.commitChunk(async tx => {
      const result = await importTaxonomy(
        tx,
        { workspaceId, actor: createdBy, job: context.runId },
        {
          workspaceId,
          treeCode: payload.tree,
          label: payload.label,
          source: payload.source,
          parsed: taxonomy.parsed,
          hash: taxonomy.hash,
          retireOldIdsOn: payload.retire_old_ids_on,
          now: new Date()
        }
      );
      return {
        done: result.categories,
        changed: result.added + result.retired,
        total: result.categories,
        checkpoint: result
      };
    });
    return context.checkpoint as Record<string, unknown>;
  }
});
