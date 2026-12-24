import { randomUUID } from 'node:crypto';
import type { AiConfig } from '../../config';
import type { FileStorage } from '../../storage/fileStorage';
import type { DatabaseAdapter } from '../../db/database';
import type {
  Classification,
  ClassificationRequest,
  Suggestion,
  SuggestionRequest
} from '../../plugins/aiProviders';
import { listAiProviders } from '../../plugins/extensions';
import {
  directionsOf,
  EXTERNAL_PREFIX,
  loadExternalAiProvider,
  type ExternalConnectorEnv
} from '../externalConnectors/externalConnector';
import { type AiModel, resolveModelSettings } from './aiModel';
import { llmClassifier, MAX_PROMPT_CATEGORIES } from './llmClassifier';
import { type Consistency, type ConsistencyRequest, llmConsistency } from './llmConsistency';
import { type Extraction, type ExtractionRequest, llmExtractor } from './llmExtractor';
import { llmProvider } from './llmProvider';
import { llmModeller, type Modelling, type ModellingRequest } from '../modelProposals/llmModeller';
import { type AltRequest, type AltText, llmAltWriter } from './llmAltWriter';
import { llmTagger, type Tagging, type TaggingRequest } from './llmTagger';

export type AiDependencies = {
  config: AiConfig;
  model: AiModel;
  storage: FileStorage;
  /** Runs the bundles of external AI providers; they are not offered without it */
  external?: ExternalConnectorEnv;
};

/** A provider that can be asked for values in a workspace. */
export type AvailableProvider = {
  code: string;
  label: string;
  /** The attribute types it can write; null when it does not say */
  types: readonly string[] | null;
  suggest(
    request: SuggestionRequest,
    signal: AbortSignal,
    /** Receives partial text while the provider writes; only some providers stream */
    onDelta?: (text: string) => void
  ): Promise<Suggestion>;
  /** Present when it can propose categories and families */
  classify?: (request: ClassificationRequest, signal: AbortSignal) => Promise<Classification>;
  /** The most categories it can choose from; no limit when left out */
  maxCategories?: number;
  /** Present when it can read the files of records; only the built-in provider does */
  extract?: (request: ExtractionRequest, signal: AbortSignal) => Promise<Extraction>;
  /** Present when it can tag images */
  tag?: (request: TaggingRequest, signal: AbortSignal) => Promise<Tagging>;
  /** Present when it can write alt text for images */
  describe?: (request: AltRequest, signal: AbortSignal) => Promise<AltText>;
  /** Present when it can propose a data model from a sample file */
  proposeModel?: (request: ModellingRequest, signal: AbortSignal) => Promise<Modelling>;
  /** Present when it can look for values of records that contradict each other */
  checkRecords?: (request: ConsistencyRequest, signal: AbortSignal) => Promise<Consistency>;
};

/** The built-in provider when the workspace has a model to use, then those of the plugins. */
export const availableProviders = async (
  db: DatabaseAdapter,
  workspaceId: string,
  { config, model, external }: Pick<AiDependencies, 'config' | 'model' | 'external'>
): Promise<AvailableProvider[]> => {
  const settings = resolveModelSettings(await db.ai.getConfig(workspaceId), config);
  return [
    ...(settings
      ? [
          {
            ...llmProvider(settings, model),
            classify: llmClassifier(settings, model),
            maxCategories: MAX_PROMPT_CATEGORIES,
            extract: llmExtractor(settings, model),
            tag: llmTagger(settings, model),
            describe: llmAltWriter(settings, model),
            proposeModel: llmModeller(settings, model),
            checkRecords: llmConsistency(settings, model)
          }
        ]
      : []),
    ...listAiProviders().map(({ code, item, config }) => ({
      code,
      label: item.label,
      types: null,
      suggest: (request: SuggestionRequest, signal: AbortSignal) =>
        item.suggest(request, { config, signal }),
      ...(item.classify && {
        classify: (request: ClassificationRequest, signal: AbortSignal) =>
          item.classify!(request, { config, signal })
      })
    })),
    ...(external ? await externalProviders(db, workspaceId, external) : [])
  ];
};

const MICROS = 1_000_000;

/** The enabled installations of the workspace whose pinned bundle is an AI provider. */
const externalProviders = async (
  db: DatabaseAdapter,
  workspaceId: string,
  env: ExternalConnectorEnv
): Promise<AvailableProvider[]> => {
  const installations = (await db.externalConnectors.listInstallations(workspaceId)).filter(
    installation => installation.enabled
  );
  if (installations.length === 0) return [];
  const bundles = new Map(
    (await db.externalConnectors.listBundles(workspaceId)).map(bundle => [bundle.id, bundle])
  );
  const found: AvailableProvider[] = [];
  for (const installation of installations) {
    const bundle = bundles.get(installation.bundle_id);
    if (!bundle || !directionsOf(bundle.manifest).includes('ai')) continue;
    const code = `${EXTERNAL_PREFIX}${installation.code}`;
    const provider = await loadExternalAiProvider(db, env, workspaceId, code, bundle.id, {
      record: async ({ operation, model, usage }) => {
        await db.aiUsage.insertUsage({
          id: randomUUID(),
          workspace_id: workspaceId,
          provider: code,
          operation,
          model,
          input_tokens: usage?.input_tokens ?? null,
          output_tokens: usage?.output_tokens ?? null,
          cost_micros: usage?.cost ? Math.round(usage.cost.amount * MICROS) : null,
          currency: usage?.cost?.currency ?? null,
          created_at: new Date()
        });
      }
    });
    found.push({
      code,
      label: provider.label,
      types: null,
      // A bundle without `suggest` still answers the other operations, so a call is refused here
      suggest:
        provider.suggest ??
        (async () => {
          throw new Error(`The provider '${code}' cannot suggest values`);
        }),
      ...(provider.classify && { classify: provider.classify }),
      ...(provider.tag && { tag: provider.tag }),
      ...(provider.describe && { describe: provider.describe })
    });
  }
  return found;
};
