import { rich } from '../i18n/rich';
import { format, t } from '../i18n/i18n';
import type { Attribute } from '@hyllahq/api-types/attributesContract';
import { Button } from '@hyllahq/components/Button';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { errorMessage } from '../attributes/attributeQueries';
import { useCan } from '../auth/workspaceAccess';
import styles from '../catalog/EntityDetailPage.module.css';
import { api } from '../lib/apiClient';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { failedCriteria, skippedNote, spellingNote } from './qualityFormat';
import { entityQualityQuery } from './qualityQueries';

/** The quality of one record per channel and locale, with what lowers it. */
export const QualityPanel = ({
  entityId,
  attributes,
  channels
}: {
  entityId: string;
  attributes: readonly Attribute[];
  channels: readonly { code: string; label: string }[];
}) => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  const quality = useQuery(entityQualityQuery(workspace, entityId));
  const canIgnore = useCan('schema.edit');
  const ignore = useMutation({
    mutationFn: (word: { word: string; locale: string }) =>
      api.quality.addIgnoredWord({ workspace, ...word }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['values', workspace, entityId, 'quality'] });
      await queryClient.invalidateQueries({ queryKey: ['quality', workspace] });
    }
  });

  const data = quality.data;
  if (!data || (data.cells.length === 0 && !data.pending)) return null;
  const attributeLabel = (id: string) =>
    attributes.find(attribute => attribute.id === id)?.label ?? id;

  return (
    <section className={styles.section} aria-label={t('common.quality')}>
      <h2 className={styles.sectionTitle}>{t('common.quality')}</h2>
      {data.pending && (
        <p className={styles.muted} role="status">
          {t('quality.checkingTheScoresAreBeing')}
        </p>
      )}
      {ignore.error && <p role="alert">{errorMessage(ignore.error)}</p>}
      <ul className={styles.missing}>
        {data.cells.map(cell => {
          const channelLabel =
            channels.find(channel => channel.code === cell.channel)?.label ?? cell.channel;
          const note = spellingNote(cell, data.spell_checker);
          const skipped = skippedNote(cell, attributeLabel);
          return (
            <li key={`${cell.channel}:${cell.locale}`}>
              {channelLabel}
              {cell.locale === '' ? '' : ` (${cell.locale})`}:{' '}
              {cell.score === null ? t('quality.notScored') : format().percent(cell.score)}
              <ul>
                {failedCriteria(cell, attributeLabel).map(failed => (
                  <li key={failed.id}>{failed.text}</li>
                ))}
                {cell.spelling.flatMap(entry =>
                  entry.words.map(({ word, suggestions }) => (
                    <li key={`${entry.attribute_id}:${word}`}>
                      {attributeLabel(entry.attribute_id)}: “<span lang={cell.locale}>{word}</span>”
                      {suggestions.length > 0 && (
                        <>
                          {rich(t('quality.didYouMean'), {
                            words: <span lang={cell.locale}>{suggestions.join(', ')}</span>
                          })}
                        </>
                      )}{' '}
                      {canIgnore && (
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          tone="neutral"
                          disabled={ignore.isPending}
                          aria-label={t('quality.addToTheDictionary', {
                            word,
                            locale: cell.locale
                          })}
                          onClick={() => ignore.mutate({ word, locale: cell.locale })}
                        >
                          {t('quality.addToDictionary')}
                        </Button>
                      )}
                    </li>
                  ))
                )}
                {note && <li className={styles.muted}>{note}</li>}
                {skipped && <li className={styles.muted}>{skipped}</li>}
              </ul>
            </li>
          );
        })}
      </ul>
    </section>
  );
};
