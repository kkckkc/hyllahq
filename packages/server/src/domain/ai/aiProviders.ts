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
import { type AiModel, resolveModelSettings } from './aiModel';
import { llmClassifier, MAX_PROMPT_CATEGORIES } from './llmClassifier';
import { type Extraction, type ExtractionRequest, llmExtractor } from './llmExtractor';
import { llmProvider } from './llmProvider';
import { llmModeller, type Modelling, type ModellingRequest } from '../modelProposals/llmModeller';
import { type AltRequest, type AltText, llmAltWriter } from './llmAltWriter';
import { llmTagger, type Tagging, type TaggingRequest } from './llmTagger';

export type AiDependencies = { config: AiConfig; model: AiModel; storage: FileStorage };

/** A provider that can be asked for values in a workspace. */
export type AvailableProvider = {
  code: string;
  label: string;
  /** The attribute types it can write; null when it does not say */
  types: readonly string[] | null;
  suggest(request: SuggestionRequest, signal: AbortSignal): Promise<Suggestion>;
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
};

/** The built-in provider when the workspace has a model to use, then those of the plugins. */
export const availableProviders = async (
  db: DatabaseAdapter,
  workspaceId: string,
  { config, model }: Pick<AiDependencies, 'config' | 'model'>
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
            proposeModel: llmModeller(settings, model)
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
    }))
  ];
};
