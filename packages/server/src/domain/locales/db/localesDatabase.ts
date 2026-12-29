import type { CatalogCriterion } from '@hyllahq/api-types/catalogsContract';
import type { TemplateLimit } from '@hyllahq/api-types/templateLimit';
import type { ContentGeneration, SettingSource } from '@hyllahq/api-types/channelsContract';
import type { MappingSettings } from '@hyllahq/api-types/channelMappings';

export type LocaleDb = {
  workspace_id: string;
  code: string;
  label: string;
  /** The locale tried next when this one has no value (sv-FI to sv-SE to en) */
  fallback_code: string | null;
  /** Switched off locales are not offered for editing; their values and fallbacks stay */
  enabled: boolean;
  /** Translations saved in the translation queue are submitted for review instead of applied */
  review_translations: boolean;
  /** `label` of the parts of the data model is in this locale. Exactly one is, if there are any. */
  is_model_language: boolean;
  created_at: Date;
};

/** A locale to store; it does not require review unless it says so. The first is the model language. */
export type LocaleInput = Omit<LocaleDb, 'review_translations' | 'is_model_language'> &
  Partial<Pick<LocaleDb, 'review_translations'>>;

/** What an update changes; whether translations need review stays as it is when left out. */
export type LocaleChanges = Pick<LocaleDb, 'label' | 'fallback_code' | 'enabled'> &
  Partial<Pick<LocaleDb, 'review_translations'>>;

export type ChannelTreeLink = {
  tree_code: string;
  role: 'navigation' | 'classification';
};

export type ChannelAttributeMapping = MappingSettings & {
  attribute_id: string;
  target_field: string;
};

export type ChannelTemplate = {
  target_field: string;
  template: string;
  locale_templates: Record<string, string>;
  /** Left out when the field can be of any length */
  limit?: TemplateLimit | undefined;
};

export type ChannelDb = {
  workspace_id: string;
  code: string;
  label: string;
  /** The catalog the channel belongs to; null when it operates directly in the workspace. */
  catalog_code: string | null;
  /** What records of its catalog must also meet to be sent, by type; none when creating a channel without it. */
  criteria?: CatalogCriterion[] | null;
  /** The locales it publishes in: its own, or those of the catalog it follows. */
  locale_codes: string[];
  /** Whose locales they are; its own when creating a channel without it. What follows is not stored. */
  locales_from?: SettingSource;
  /** The category trees the channel uses, each for one role. */
  category_trees: ChannelTreeLink[];
  /** Whether records without a category are held back; false when creating a channel without it. */
  requires_category?: boolean;
  /** The variant level the channel syndicates; null means the root. */
  syndication_level: number | null;
  /** The currencies the channel takes, its own or those of the catalog it follows; empty means any. */
  currency_codes: string[];
  /** Whose currencies they are, as for `locales_from`. */
  currencies_from?: SettingSource;
  /** The channel's own field name for an attribute; one per attribute and per field name. */
  attribute_mappings: ChannelAttributeMapping[];
  /** Fields composed from attribute values; a field name is used once. */
  templates: ChannelTemplate[];
  /** Optional content generation settings; omitted when creating a channel without them. */
  content_generation?: ContentGeneration | null;
  /** Set while nothing is sent to its targets. Only changed with `setChannelPause`. */
  paused?: ChannelPause | null;
  created_at: Date;
};

/** What an update replaces. The locales and currencies become the channel's own unless they are said to be those of its catalog. */
export type ChannelChanges = Pick<
  ChannelDb,
  | 'label'
  | 'catalog_code'
  | 'criteria'
  | 'locale_codes'
  | 'category_trees'
  | 'syndication_level'
  | 'currency_codes'
  | 'attribute_mappings'
  | 'templates'
  | 'content_generation'
  | 'requires_category'
  | 'locales_from'
  | 'currencies_from'
>;

/** The codes to store with the channel: none when it follows its catalog. */
export const ownCodes = (codes: readonly string[], from: SettingSource | undefined) =>
  new Set(from === 'catalog' ? [] : codes);

export type ChannelPause = { at: Date; by: string | null; by_name: string | null };

/** The tables whose rows have a `label` and translations of it in `labels`. */
export const LABELLED_TABLES = ['entity_type', 'family', 'attribute_group', 'attribute'] as const;

export type LocalesDatabase = {
  /** Locks the workspace's locales against other changes until the transaction ends. Call inside a transaction, before reading what the change depends on. */
  lockLocales(workspaceId: string): Promise<void>;
  listLocales(workspaceId: string): Promise<LocaleDb[]>;
  getLocale(workspaceId: string, code: string): Promise<LocaleDb | null>;
  /** Throws a DatabaseError with code `unique` when the code is taken, `foreign` for an unknown fallback. */
  createLocale(locale: LocaleInput): Promise<void>;
  /** Changes the label, fallback, whether the locale is enabled and whether translations need review. Throws a DatabaseError with code `foreign` for an unknown fallback. False when the locale does not exist. */
  updateLocale(workspaceId: string, code: string, changes: LocaleChanges): Promise<boolean>;
  /** True when a channel, a catalog, another locale's fallback, a stored value, a member grant or localized asset data refers to the locale. */
  isLocaleInUse(workspaceId: string, code: string): Promise<boolean>;
  /** False when the locale does not exist. Throws a DatabaseError with code `foreign` when a foreign key prevents its deletion, including localized asset data. */
  deleteLocale(workspaceId: string, code: string): Promise<boolean>;
  /** The locale that `label` of the parts of the data model is in; null when there are no locales. */
  getModelLanguage(workspaceId: string): Promise<string | null>;
  /**
   * Makes a locale the model language. Names with a translation into it get that as `label`, and
   * what was there becomes a translation; the rest keep their text. Run in a transaction.
   */
  setModelLanguage(workspaceId: string, code: string): Promise<void>;
  /** Removes the translations of names into the locale. Run in a transaction. */
  deleteModelLabels(workspaceId: string, code: string): Promise<void>;

  listChannels(workspaceId: string): Promise<ChannelDb[]>;
  getChannel(workspaceId: string, code: string): Promise<ChannelDb | null>;
  /** Throws a DatabaseError with code `unique` when the code is taken or a field name is used twice, `foreign` for an unknown locale or attribute. Run in a transaction. */
  createChannel(channel: ChannelDb): Promise<void>;
  /** Replaces the label, catalog, locales, category trees, syndication level, currencies, attribute mappings and templates, and the conditions, content generation settings and category requirement when supplied. Throws a DatabaseError with code `foreign` for an unknown locale, tree or attribute, and `unique` for a field name used twice. False when the channel does not exist. Run in a transaction. */
  updateChannel(workspaceId: string, code: string, changes: ChannelChanges): Promise<boolean>;
  /** True when a requirement or a stored value refers to the channel. */
  isChannelInUse(workspaceId: string, code: string): Promise<boolean>;
  /** Removes the channel with its locale, category tree, currency and mapping links and its templates. False when the channel does not exist. Run in a transaction. */
  deleteChannel(workspaceId: string, code: string): Promise<boolean>;
  /**
   * Whether nothing may be sent to the targets of the channel. Keeps it from being paused or
   * resumed until the transaction ends, so call it before locking a target.
   */
  isChannelPaused(workspaceId: string, code: string): Promise<boolean>;
  /** Pauses the channel, or resumes it with null. False when it was so already. Run in a transaction. */
  setChannelPause(
    workspaceId: string,
    code: string,
    pause: Pick<ChannelPause, 'at' | 'by'> | null
  ): Promise<boolean>;
  /** Sets the variant level a channel syndicates. False when the channel does not exist. */
  setChannelSyndicationLevel(
    workspaceId: string,
    code: string,
    level: number | null
  ): Promise<boolean>;
};

/** `sv-FI` gives `['sv-SE', 'en']`. Stops at a repeated code, so a cycle cannot loop forever. */
export const fallbackChain = (
  locales: readonly Pick<LocaleDb, 'code' | 'fallback_code'>[],
  code: string
) => {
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
