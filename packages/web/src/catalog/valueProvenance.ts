import { format, t } from '../i18n/i18n';
import {
  isAiSource,
  isRuleSource,
  isTranslationSource,
  translationSource,
  UI_SOURCE
} from '@hyllahq/api-types/attributeOwnership';
import { AI_TRANSLATION_SERVICE } from '@hyllahq/api-types/translationsContract';
import { upstreamSource } from '@hyllahq/api-types/workspacePublicationsContract';
import { providerLabel } from '../ai/aiFormat';
import type { ValueProvenance } from '@hyllahq/api-types/valuesContract';
import { relativeTime } from './relativeTime';

/** What names the source of the values another workspace publishes here. */
const UPSTREAM_PREFIX = upstreamSource('');

/**
 * A source as people say it: hand edits, AI and translation services by name, other sources by
 * their code.
 */
export const sourceLabel = (source: string, ruleNames?: ReadonlyMap<string, string>) => {
  if (source === UI_SOURCE) return t('catalog.handEdit');
  if (isRuleSource(source) && source !== 'rule:*') {
    const code = source.slice('rule:'.length);
    return t('rules.sourceRule', { name: ruleNames?.get(code) ?? code });
  }
  if (source === translationSource(AI_TRANSLATION_SERVICE)) return t('translations.sourceAi');
  if (isTranslationSource(source)) {
    return t('translations.sourceService', { service: source.slice('translation:'.length) });
  }
  if (source.startsWith(UPSTREAM_PREFIX)) {
    return t('catalog.sourceUpstream', { workspace: source.slice(UPSTREAM_PREFIX.length) });
  }
  if (!isAiSource(source)) return source;
  return t('ai.sourceAi', { provider: providerLabel(source.slice('ai:'.length)) });
};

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
export const describeProvenance = (
  provenance: ValueProvenance,
  now: Date = new Date(),
  ruleNames?: ReadonlyMap<string, string>
) => ({
  source: sourceLabel(provenance.source, ruleNames),
  // Rules write as the system, so a person on a value of one is who approved it
  writer:
    isRuleSource(provenance.source) && provenance.actor !== null
      ? t('catalog.approvedBy', { name: provenance.actor.name })
      : writerLabel(provenance),
  when: relativeTime(provenance.updated_at, now),
  /** The exact time, for a hover title */
  at: format().dateTime(provenance.updated_at),
  job: provenance.job,
  rawRef: provenance.raw_ref
});

export type SourceKind = 'hand' | 'ai' | 'rule' | 'translation' | 'upstream' | 'import';

/** What kind of source wrote a value, for the tag in front of it. */
export const sourceKind = (source: string): SourceKind => {
  if (source === UI_SOURCE) return 'hand';
  if (isRuleSource(source)) return 'rule';
  if (isTranslationSource(source)) return 'translation';
  if (source.startsWith(UPSTREAM_PREFIX)) return 'upstream';
  return isAiSource(source) ? 'ai' : 'import';
};
