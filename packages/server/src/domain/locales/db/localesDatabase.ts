export type LocaleDb = {
  workspace_id: string;
  code: string;
  label: string;
  /** The locale tried next when this one has no value (sv-FI to sv-SE to en) */
  fallback_code: string | null;
  created_at: Date;
};

export type ChannelDb = {
  workspace_id: string;
  code: string;
  label: string;
  locale_codes: string[];
  created_at: Date;
};

export type LocalesDatabase = {
  listLocales(workspaceId: string): Promise<LocaleDb[]>;
  getLocale(workspaceId: string, code: string): Promise<LocaleDb | null>;
  /** Throws a DatabaseError with code `unique` when the code is taken, `foreign` for an unknown fallback. */
  createLocale(locale: LocaleDb): Promise<void>;

  listChannels(workspaceId: string): Promise<ChannelDb[]>;
  getChannel(workspaceId: string, code: string): Promise<ChannelDb | null>;
  /** Throws a DatabaseError with code `unique` when the code is taken, `foreign` for an unknown locale. Run in a transaction. */
  createChannel(channel: ChannelDb): Promise<void>;
};

/** `sv-FI` gives `['sv-SE', 'en']`. Stops at a repeated code, so a cycle cannot loop forever. */
export const fallbackChain = (locales: readonly LocaleDb[], code: string) => {
  const byCode = new Map(locales.map(locale => [locale.code, locale]));
  const chain: string[] = [];
  const seen = new Set([code]);
  let next = byCode.get(code)?.fallback_code ?? null;
  while (next !== null && !seen.has(next)) {
    chain.push(next);
    seen.add(next);
    next = byCode.get(next)?.fallback_code ?? null;
  }
  return chain;
};
