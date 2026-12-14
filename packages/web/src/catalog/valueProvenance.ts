import { format, t } from '../i18n/i18n';
import { UI_SOURCE } from '@hyllahq/api-types/attributeOwnership';
import type { ValueProvenance } from '@hyllahq/api-types/valuesContract';
import { relativeTime } from './relativeTime';

/** A source as people say it: hand edits by name, other sources by their code. */
export const sourceLabel = (source: string) =>
  source === UI_SOURCE ? t('catalog.handEdit') : source;

/** Who wrote a value: the user, and the API token when it went through one. */
export const writerLabel = ({ actor, token }: Pick<ValueProvenance, 'actor' | 'token'>) => {
  if (token !== null) {
    return actor === null
      ? t('catalog.byApiToken', { token: token.name })
      : t('catalog.userApiToken', { user: actor.name, token: token.name });
  }
  return actor?.name ?? t('audit.actorSystem');
};

/** The lines that say where a value came from, in the order they are shown. */
export const describeProvenance = (provenance: ValueProvenance, now: Date = new Date()) => ({
  source: sourceLabel(provenance.source),
  writer: writerLabel(provenance),
  when: relativeTime(provenance.updated_at, now),
  /** The exact time, for a hover title */
  at: format().dateTime(provenance.updated_at),
  job: provenance.job,
  rawRef: provenance.raw_ref
});
