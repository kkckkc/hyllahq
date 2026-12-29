import {
  type Labelled,
  type Labels,
  labelFor,
  labelLocalesOf
} from '@hyllahq/api-types/modelLabels';
import { resolvePreferences } from '@hyllahq/api-types/preferences';
import { ORPCError } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import { type AuthenticatedEvent, isTokenCall } from '../../middleware/auth';
import { fallbackChain } from './db/localesDatabase';

/** The names by locale, with the one in the model language, which is stored as `label` only. */
export const allLabels = ({ label, labels }: Labelled, modelLanguage: string | null): Labels =>
  modelLanguage === null ? {} : { [modelLanguage]: label, ...labels };

/**
 * The translations to store for what a caller sent; undefined, which keeps those there are, when
 * they were left out. The name in the model language may be among them if it is the `label`.
 */
export const labelsToStore = async (
  db: DatabaseAdapter,
  workspace: string,
  label: string,
  input: Readonly<Labels> | undefined
): Promise<Labels | undefined> => {
  if (input === undefined) return undefined;
  const locales = await db.locales.listLocales(workspace);
  const known = new Map(locales.map(locale => [locale.code, locale]));
  const stored: Labels = {};
  for (const [code, value] of Object.entries(input)) {
    const text = value.trim();
    const locale = known.get(code);
    if (!locale) {
      throw new ORPCError('BAD_REQUEST', { message: `Locale '${code}' not found` });
    }
    if (locale.is_model_language) {
      if (text !== '' && text !== label.trim()) {
        throw new ORPCError('BAD_REQUEST', {
          message: `The name in '${code}', the model language, is the label`
        });
      }
    } else if (text !== '') stored[code] = text;
  }
  return stored;
};

export type ModelLabeller = (item: Labelled) => string;

/**
 * The locales the caller wants names in. None for systems, which call with an API token, so that
 * what they read is in the model language and does not follow someone's preferences.
 */
export const nameLocalesOf = (event: AuthenticatedEvent): string[] =>
  isTokenCall(event) ? [] : labelLocalesOf(resolvePreferences(event.context.user));

/** Names parts of the data model in the first of the locales there is a name in; see `labelFor`. */
export const labellerIn = async (
  db: DatabaseAdapter,
  workspace: string,
  locales: readonly string[]
): Promise<ModelLabeller> => {
  if (locales.length === 0) return item => item.label;
  const modelLanguage = await db.locales.getModelLanguage(workspace);
  return item => labelFor({ label: item.label, labels: allLabels(item, modelLanguage) }, locales);
};

/** Names parts of the data model in the language of the caller. */
export const modelLabeller = (db: DatabaseAdapter, workspace: string, event: AuthenticatedEvent) =>
  labellerIn(db, workspace, nameLocalesOf(event));

/** Names parts of the data model in a locale that is published, or the first of its fallbacks. */
export const publishedLabeller = async (
  db: DatabaseAdapter,
  workspace: string,
  locale: string
): Promise<ModelLabeller> => {
  const locales = await db.locales.listLocales(workspace);
  const modelLanguage = locales.find(one => one.is_model_language)?.code ?? null;
  const chain = [locale, ...fallbackChain(locales, locale)];
  return item => {
    const labels = allLabels(item, modelLanguage);
    const code = chain.find(one => labels[one] !== undefined);
    return code === undefined ? item.label : labels[code]!;
  };
};
