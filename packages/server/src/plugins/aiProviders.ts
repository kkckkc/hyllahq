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
};
