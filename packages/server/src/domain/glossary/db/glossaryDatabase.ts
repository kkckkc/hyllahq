export type GlossaryTermDb = {
  id: string;
  workspace_id: string;
  /** The language translated into; '' for every language */
  locale: string;
  term: string;
  /** Null for a term that is not translated */
  translation: string | null;
  created_at: Date;
  updated_at: Date;
};

export type GlossaryDatabase = {
  /** By term and locale; with `locales`, only the terms of those. */
  listTerms(workspaceId: string, locales?: readonly string[]): Promise<GlossaryTermDb[]>;
  getTerm(workspaceId: string, id: string): Promise<GlossaryTermDb | null>;
  /** A term is unique for its locale, ignoring case. */
  insertTerm(term: GlossaryTermDb): Promise<void>;
  updateTerm(term: GlossaryTermDb): Promise<void>;
  deleteTerm(workspaceId: string, id: string): Promise<boolean>;
  deleteTermsOfLocale(workspaceId: string, locale: string): Promise<void>;
};
