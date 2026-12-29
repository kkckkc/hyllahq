import { type Labelled, labelFor } from '@hyllahq/api-types/modelLabels';
import { nameLocales } from '../i18n/i18n';

/**
 * Items of the data model named in the language of the user, for the `select` of their queries.
 * `label` is then what to show; an editor takes the name in each language from `labels`.
 */
export const inUserLanguage = <T extends Labelled>(items: T[]): T[] =>
  items.map(item => ({ ...item, label: labelFor(item, nameLocales()) }));
