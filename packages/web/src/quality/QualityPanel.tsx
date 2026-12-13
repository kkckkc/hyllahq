import type { Attribute } from '@hyllahq/api-types/attributesContract';
import { Button } from '@hyllahq/components/Button';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { errorMessage } from '../attributes/attributeQueries';
import { useCan } from '../auth/workspaceAccess';
import styles from '../catalog/EntityDetailPage.module.css';
import { api } from '../lib/apiClient';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { failedCriteria, spellingNote } from './qualityFormat';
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
    <section className={styles.section} aria-label="Quality">
      <h2 className={styles.sectionTitle}>Quality</h2>
      {data.pending && (
        <p className={styles.muted} role="status">
          Checking… the scores are being updated.
        </p>
      )}
      {ignore.error && <p role="alert">{errorMessage(ignore.error)}</p>}
      <ul className={styles.missing}>
        {data.cells.map(cell => {
          const channelLabel =
            channels.find(channel => channel.code === cell.channel)?.label ?? cell.channel;
          const note = spellingNote(cell, data.spell_checker);
          return (
            <li key={`${cell.channel}:${cell.locale}`}>
              {channelLabel}
              {cell.locale === '' ? '' : ` (${cell.locale})`}:{' '}
              {cell.score === null ? 'not scored' : `${cell.score}%`}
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
                          , did you mean <span lang={cell.locale}>{suggestions.join(', ')}</span>?
                        </>
                      )}{' '}
                      {canIgnore && (
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          tone="neutral"
                          disabled={ignore.isPending}
                          aria-label={`Add ${word} to the ${cell.locale} dictionary`}
                          onClick={() => ignore.mutate({ word, locale: cell.locale })}
                        >
                          Add to dictionary
                        </Button>
                      )}
                    </li>
                  ))
                )}
                {note && <li className={styles.muted}>{note}</li>}
              </ul>
            </li>
          );
        })}
      </ul>
    </section>
  );
};
