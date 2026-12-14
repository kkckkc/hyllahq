import { t } from '../i18n/i18n';
import { UI_SOURCE } from '@hyllahq/api-types/attributeOwnership';
import { importSourceValueSource } from '@hyllahq/api-types/transfersContract';
import { Button } from '@hyllahq/components/Button';
import { Select, SelectContent, SelectItem, SelectTrigger } from '@hyllahq/components/Select';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { importSourcesQuery } from '../transfers/importSourceQueries';
import { moveSource } from './attributeDraft';
import styles from './AttributeSources.module.css';
import { useWorkspaceId } from '../workspaces/currentWorkspace';

/** How a source or pattern reads in the list. */
export const sourceLabel = (source: string) => {
  if (source === UI_SOURCE) return t('attributes.setByHand');
  if (source === '*') return t('attributes.anyOtherSource');
  if (source === 'rule:*') return t('attributes.rules');
  if (source === 'import:*') return t('attributes.anyImport');
  if (source === 'import') return t('attributes.oneOffImports');
  return source;
};

/**
 * The ordered list of sources that may write an attribute. The first owns it: when that is not
 * a hand edit, the attribute is read-only in the record editor. Without `onChange` the list is
 * only shown, as for a precedence that is inherited.
 */
export const AttributeSources = ({
  sources,
  onChange
}: {
  sources: string[];
  onChange?: (sources: string[]) => void;
}) => {
  const workspace = useWorkspaceId();
  const { data: importSources = [] } = useQuery(importSourcesQuery(workspace));
  // One message per change, in a status region that is always present
  const [status, setStatus] = useState('');

  const choices = !onChange
    ? []
    : [
        UI_SOURCE,
        ...importSources.map(source => importSourceValueSource(source.code)),
        'import:*',
        'import',
        'rule:*',
        '*'
      ].filter((source, index, all) => !sources.includes(source) && all.indexOf(source) === index);

  const move = (index: number, step: -1 | 1) => {
    const moved = moveSource(sources, index, step);
    onChange?.(moved);
    const position = moved.indexOf(sources[index]!) + 1;
    setStatus(
      t(position === 1 ? 'attributes.movedNowOwner' : 'attributes.movedToPosition', {
        source: sourceLabel(sources[index]!),
        position,
        total: moved.length
      })
    );
  };

  const remove = (index: number) => {
    const removed = sources[index]!;
    onChange?.(sources.filter((_, other) => other !== index));
    setStatus(t('attributes.sourceRemoved', { source: sourceLabel(removed) }));
  };

  return (
    <div className={styles.sources}>
      <ol className={styles.list} aria-label={t('attributes.sourcesHighestPrecedenceFirst')}>
        {sources.map((source, index) => (
          <li key={source} className={styles.item}>
            <span className={styles.position}>{index + 1}</span>
            <span className={styles.name}>
              {sourceLabel(source)}
              {sourceLabel(source) !== source && <span className={styles.code}>{source}</span>}
            </span>
            {index === 0 && <span className={styles.owner}>{t('attributes.owner')}</span>}
            {onChange && (
              <span className={styles.actions}>
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label={t('attributes.moveUp', { sourceLabel: sourceLabel(source) })}
                  disabled={index === 0}
                  onClick={() => move(index, -1)}
                >
                  ↑
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label={t('attributes.moveDown', { sourceLabel: sourceLabel(source) })}
                  disabled={index === sources.length - 1}
                  onClick={() => move(index, 1)}
                >
                  ↓
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  tone="danger"
                  aria-label={t('attributes.remove', { sourceLabel: sourceLabel(source) })}
                  disabled={sources.length === 1}
                  onClick={() => remove(index)}
                >
                  ×
                </Button>
              </span>
            )}
          </li>
        ))}
      </ol>
      {choices.length > 0 && (
        <Select
          value={null}
          onValueChange={value => {
            if (typeof value !== 'string') return;
            onChange?.([...sources, value]);
            setStatus(
              t('attributes.sourceAdded', {
                source: sourceLabel(value),
                position: sources.length + 1
              })
            );
          }}
        >
          <SelectTrigger
            size="sm"
            aria-label={t('attributes.addASource')}
            placeholder={t('attributes.addASource2')}
          />
          <SelectContent>
            {choices.map(choice => (
              <SelectItem key={choice} value={choice}>
                {sourceLabel(choice)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
      <p role="status" className={styles.visuallyHidden}>
        {status}
      </p>
    </div>
  );
};
