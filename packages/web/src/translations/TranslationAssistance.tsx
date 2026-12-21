import { Button } from '@hyllahq/components/Button';
import { useQuery } from '@tanstack/react-query';
import { errorMessage } from '../attributes/attributeQueries';
import { t } from '../i18n/i18n';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import {
  type TranslationAddress,
  translationAssistanceQuery,
  translationServicesQuery,
  useSuggestTranslation
} from './translationQueries';
import styles from './TranslationsPage.module.css';

/** Beside the editor: the glossary terms of the source and earlier translations of similar texts. */
export const TranslationAssistance = ({
  address,
  readOnly,
  onUse
}: {
  address: TranslationAddress;
  readOnly: boolean;
  onUse: (translation: string) => void;
}) => {
  const workspace = useWorkspaceId();
  const assistance = useQuery(translationAssistanceQuery(workspace, address));
  // Only sandboxed services translate on request
  const services = useQuery(translationServicesQuery(workspace));
  const suggesters = services.data?.filter(service => service.code.startsWith('sandbox.')) ?? [];
  const suggest = useSuggestTranslation();

  return (
    <aside aria-label={t('translations.assistance')} className={styles.assistance}>
      {suggesters.length > 0 && (
        <>
          {suggesters.map(service => (
            <Button
              key={service.code}
              type="button"
              variant="ghost"
              tone="neutral"
              size="sm"
              disabled={readOnly || suggest.isPending}
              onClick={() => suggest.mutate({ ...address, service: service.code })}
            >
              {t('translations.suggestWith', { service: service.label })}
            </Button>
          ))}
          {suggest.isPending && <p className={styles.muted}>{t('translations.suggesting')}</p>}
          {suggest.error && <p role="alert">{errorMessage(suggest.error)}</p>}
          {suggest.data && (
            <button
              type="button"
              className={styles.match}
              title={t('translations.useMatch')}
              disabled={readOnly}
              onClick={() => onUse(suggest.data.value)}
            >
              <span className={styles.matchTop}>
                <span className={styles.hint}>{suggest.data.service_label}</span>
              </span>
              <span>{suggest.data.value}</span>
            </button>
          )}
        </>
      )}
      {assistance.error && <p role="alert">{errorMessage(assistance.error)}</p>}
      {assistance.isPending && <p className={styles.muted}>{t('common.loading')}</p>}
      {assistance.data && (
        <>
          <h2 className={styles.assistanceTitle}>{t('translations.glossaryInText')}</h2>
          {assistance.data.glossary.length === 0 ? (
            <p className={styles.hint}>{t('translations.noTerms')}</p>
          ) : (
            <dl className={styles.terms}>
              {assistance.data.glossary.map(({ term, translation }) => (
                <div key={term} className={styles.term}>
                  <dt>{term}</dt>
                  <dd className={translation === null ? styles.keep : undefined}>
                    {translation ?? t('translations.doNotTranslate')}
                  </dd>
                </div>
              ))}
            </dl>
          )}
          <h2 className={styles.assistanceTitle}>{t('translations.memory')}</h2>
          {assistance.data.matches.length === 0 ? (
            <p className={styles.hint}>{t('translations.noMatches')}</p>
          ) : (
            assistance.data.matches.map(match => (
              <button
                key={match.target}
                type="button"
                className={styles.match}
                title={t('translations.useMatch')}
                disabled={readOnly}
                onClick={() => onUse(match.target)}
              >
                <span className={styles.matchTop}>
                  <span className={styles.score}>
                    {t('translations.matchScore', { score: match.score })}
                  </span>
                  <span className={styles.hint}>
                    {match.entity
                      ? t('translations.matchOrigin', {
                          record: match.entity.title,
                          attribute: match.attribute_label
                        })
                      : t('translations.deletedRecord')}
                  </span>
                </span>
                <span className={styles.matchSource}>{match.source}</span>
                <span>{match.target}</span>
              </button>
            ))
          )}
        </>
      )}
    </aside>
  );
};
