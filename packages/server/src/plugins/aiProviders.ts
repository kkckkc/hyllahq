export type SuggestionRequest = {
  attribute: {
    code: string;
    label: string;
    description: string;
    type: string;
    config: unknown;
  };
  /** `*` when the value is not scoped */
  locale: string;
  catalog: string;
  channel: string;
  /** The values of the record that the user asking may read, by attribute code */
  values: Record<string, unknown>;
  instructions: string | null;
};

export type Suggestion = {
  /** A value of the attribute's type */
  value: unknown;
  /** Kept with the value as its provenance */
  model: string;
  /** What the model was given beyond the request, such as the prompt; kept with the value */
  input?: unknown;
};

/** What a provider is asked when it classifies a record. */
export type ClassificationRequest = {
  /** The values of the record that the user asking may read, by attribute code */
  values: Record<string, unknown>;
  entityType: { code: string; label: string };
  /** The categories to choose from, with their path from the root; empty when none are asked for */
  categories: { id: string; path: string[] }[];
  /** The families to choose from; empty when no family is asked for */
  families: { id: string; code: string; label: string }[];
  current: { familyId: string; categoryIds: string[] };
  instructions: string | null;
};

export type ClassificationChoice = {
  /** The id of one of the categories or families of the request */
  id: string;
  /** How sure the provider is, from 0 to 1 */
  confidence: number;
  reason?: string | null;
};

export type Classification = {
  categories: ClassificationChoice[];
  family: ClassificationChoice | null;
  /** Kept with the proposals as their provenance */
  model: string;
  /** What the model was given beyond the request, such as the prompt */
  input?: unknown;
};

/**
 * Proposes values. A suggestion is stored as a proposal of source `ai:<plugin>.<code>` and does
 * not show until a user accepts it. A method so that providers of different configs fit in one
 * list.
 */
export type PluginAiProvider<Config = unknown> = {
  /** The code without the plugin prefix */
  code: string;
  label: string;
  suggest(
    request: SuggestionRequest,
    context: { config: Config; signal: AbortSignal }
  ): Promise<Suggestion>;
  /** Proposes categories and a family for a record; optional. */
  classify?(
    request: ClassificationRequest,
    context: { config: Config; signal: AbortSignal }
  ): Promise<Classification>;
};
