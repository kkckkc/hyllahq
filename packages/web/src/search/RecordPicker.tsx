import { Field, FieldLabel } from '@hyllahq/components/Field';
import { Input } from '@hyllahq/components/Input';
import { useState } from 'react';
import { t } from '../i18n/i18n';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { useQuickSearch } from './quickSearchQueries';
import styles from './RecordPicker.module.css';

type FoundRecord = ReturnType<typeof useQuickSearch>['items'][number];

/** Finds a record by its name, identifier or id. `offers` says which of those found can be picked. */
export const RecordPicker = ({
  label,
  offers,
  onPick
}: {
  label: string;
  offers: (record: FoundRecord) => boolean;
  onPick: (record: { id: string; title: string }) => void;
}) => {
  const workspace = useWorkspaceId();
  const [text, setText] = useState('');
  const search = useQuickSearch(workspace, text, true);
  const items = search.items.filter(offers);
  return (
    <>
      <Field>
        <FieldLabel>{label}</FieldLabel>
        <Input
          type="search"
          autoComplete="off"
          spellCheck={false}
          placeholder={t('catalog.nameIdentifierOrId')}
          value={text}
          onChange={event => setText(event.target.value)}
          // Enter must not submit the dialog's form
          onKeyDown={event => event.key === 'Enter' && event.preventDefault()}
        />
      </Field>
      <ul className={styles.results} aria-label={t('catalog.matchingRecords')}>
        {items.map(item => (
          <li key={item.id}>
            <button type="button" className={styles.result} onClick={() => onPick(item)}>
              <span>{item.title}</span>
              <span className={styles.muted}>
                {item.match.label}: {item.match.text}
              </span>
            </button>
          </li>
        ))}
      </ul>
      <p className={styles.muted} role="status">
        {search.failed
          ? t('catalog.theSearchFailed')
          : text !== '' && !search.searching && items.length === 0
            ? t('catalog.noOtherRecordMatches')
            : ''}
      </p>
    </>
  );
};
