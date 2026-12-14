import type { AiConfig } from '../../config';
import type { DatabaseAdapter } from '../../db/database';
import type { Suggestion, SuggestionRequest } from '../../plugins/aiProviders';
import { listAiProviders } from '../../plugins/extensions';
import { type AiModel, resolveModelSettings } from './aiModel';
import { llmProvider } from './llmProvider';

export type AiDependencies = { config: AiConfig; model: AiModel };

/** A provider that can be asked for values in a workspace. */
export type AvailableProvider = {
  code: string;
  label: string;
  /** The attribute types it can write; null when it does not say */
  types: readonly string[] | null;
  suggest(request: SuggestionRequest, signal: AbortSignal): Promise<Suggestion>;
};

/** The built-in provider when the workspace has a model to use, then those of the plugins. */
export const availableProviders = async (
  db: DatabaseAdapter,
  workspaceId: string,
  { config, model }: AiDependencies
): Promise<AvailableProvider[]> => {
  const settings = resolveModelSettings(await db.ai.getConfig(workspaceId), config);
  return [
    ...(settings ? [llmProvider(settings, model)] : []),
    ...listAiProviders().map(({ code, item, config }) => ({
      code,
      label: item.label,
      types: null,
      suggest: (request: SuggestionRequest, signal: AbortSignal) =>
        item.suggest(request, { config, signal })
    }))
  ];
};
