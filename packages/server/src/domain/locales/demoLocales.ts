import type { DatabaseAdapter } from '../../db/database';

const demoLocales = [
  { code: 'en', label: 'English', fallback_code: null },
  { code: 'sv-SE', label: 'Swedish (Sweden)', fallback_code: 'en' },
  { code: 'sv-FI', label: 'Swedish (Finland)', fallback_code: 'sv-SE' }
];

// The web shop sells sizes; the print catalogue shows models
const demoChannels = [
  {
    code: 'web',
    label: 'Web shop',
    locale_codes: ['en', 'sv-SE', 'sv-FI'],
    syndication_level: 2
  },
  {
    code: 'print',
    label: 'Print catalogue',
    locale_codes: ['en', 'sv-SE'],
    syndication_level: null
  }
];

/** Adds a few locales and channels. Does nothing when the workspace already has locales. */
export const seedDemoLocales = async (db: DatabaseAdapter, workspaceId = 'default') =>
  db.core.transaction(async tx => {
    await tx.locales.lockLocales(workspaceId);
    if ((await tx.locales.listLocales(workspaceId)).length > 0) return { locales: 0, channels: 0 };
    const now = new Date();
    for (const locale of demoLocales) {
      await tx.locales.createLocale({
        ...locale,
        workspace_id: workspaceId,
        enabled: true,
        created_at: now
      });
    }
    for (const channel of demoChannels) {
      await tx.locales.createChannel({
        ...channel,
        catalog_code: null,
        category_trees: [],
        currency_codes: [],
        attribute_mappings: [],
        templates: [],
        workspace_id: workspaceId,
        created_at: now
      });
    }
    return { locales: demoLocales.length, channels: demoChannels.length };
  });

/** Names the demo model in Swedish as well, in a workspace that has the language. */
export const swedishNames = async (db: DatabaseAdapter, workspaceId: string) => {
  const locale = await db.locales.getLocale(workspaceId, 'sv-SE');
  return (name: string | undefined): Record<string, string> =>
    locale === null || locale.is_model_language || name === undefined ? {} : { 'sv-SE': name };
};
