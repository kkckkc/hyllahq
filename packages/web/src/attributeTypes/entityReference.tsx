import { t } from '../i18n/i18n';
import type { Attribute } from '@hyllahq/api-types/attributesContract';
import { Input } from '@hyllahq/components/Input';
import { Switch } from '@hyllahq/components/Switch';
import { CloseIcon } from '@hyllahq/components/icons';
import { useQueries, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '../lib/apiClient';
import { useQuickSearch } from '../search/quickSearchQueries';
import { entityTypesQuery } from '../entities/entityTypeQueries';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { asList, isEmptyDraft } from './drafts';
import styles from './entityReference.module.css';
import { defineWidget, type InputProps, type SettingsProps } from './widget';
import { SettingRow, SettingsGrid } from './SettingsGrid';

type Config = Extract<Attribute, { type: 'entity_reference' }>['config'];

/** The title of a record, found by asking for its id; the id itself until it is known. */
const useTitles = (workspace: string, ids: string[]) => {
  const results = useQueries({
    queries: ids.map(id => ({
      queryKey: ['entities', 'search', workspace, 'title', id],
      queryFn: () => api.entities.quickSearch({ workspace, q: id }),
      staleTime: 60_000,
      retry: false
    }))
  });
  return new Map(
    ids.map((id, index) => [
      id,
      results[index]?.data?.items.find(item => item.id === id)?.title ?? id
    ])
  );
};

// Records are picked by searching for them; what is held shows as their titles
const ValueField = ({ attribute, draft, disabled, onChange }: InputProps) => {
  const workspace = useWorkspaceId();
  const [text, setText] = useState('');
  const { data: entityTypes = [] } = useQuery(entityTypesQuery(workspace));
  const config = attribute.type === 'entity_reference' ? attribute.config : undefined;
  const multiple = config?.multiple === true;
  const items = draft.kind === 'list' ? draft.items : [];
  const titles = useTitles(workspace, items);
  const allowed = new Set(
    entityTypes.filter(type => config?.entity_types.includes(type.code)).map(type => type.id)
  );
  const search = useQuickSearch(workspace, text, true);
  const matches = search.items.filter(
    item => !items.includes(item.id) && (allowed.size === 0 || allowed.has(item.entity_type_id))
  );
  const set = (next: string[]) => onChange({ kind: 'list', items: next });
  const full = !multiple && items.length > 0;
  return (
    <div className={styles.field}>
      {items.length > 0 && (
        <ul className={styles.chips} aria-label={attribute.label}>
          {items.map(id => (
            <li key={id} className={styles.chip}>
              <span title={id}>{titles.get(id)}</span>
              {!disabled && (
                <button
                  type="button"
                  className={styles.remove}
                  aria-label={t('attributeTypes.removeRecord', { title: titles.get(id) ?? id })}
                  onClick={() => set(items.filter(other => other !== id))}
                >
                  <CloseIcon />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {!full && (
        <>
          <Input
            type="search"
            autoComplete="off"
            spellCheck={false}
            aria-label={attribute.label}
            placeholder={t('attributeTypes.findRecord')}
            disabled={disabled}
            value={text}
            onChange={event => setText(event.target.value)}
            // Enter must not submit a surrounding form
            onKeyDown={event => event.key === 'Enter' && event.preventDefault()}
          />
          {text !== '' && (
            <ul className={styles.results} aria-label={t('attributeTypes.matchingRecords')}>
              {matches.map(item => (
                <li key={item.id}>
                  <button
                    type="button"
                    className={styles.result}
                    onClick={() => {
                      set(multiple ? [...items, item.id] : [item.id]);
                      setText('');
                    }}
                  >
                    <span>{item.title}</span>
                    <span className={styles.muted}>{item.entity_type_label}</span>
                  </button>
                </li>
              ))}
              {matches.length === 0 && !search.searching && (
                <li className={styles.muted} role="status">
                  {search.failed
                    ? t('catalog.theSearchFailed')
                    : t('attributeTypes.noMatchingRecord')}
                </li>
              )}
            </ul>
          )}
        </>
      )}
    </div>
  );
};

const Settings = ({ draft, editing, change }: SettingsProps) => {
  const workspace = useWorkspaceId();
  const { data: entityTypes = [] } = useQuery(entityTypesQuery(workspace));
  return (
    <SettingsGrid>
      <SettingRow label={t('attributeTypes.allowedEntityTypes')}>
        <fieldset
          aria-label={t('attributeTypes.allowedEntityTypes')}
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            gap: '0.25rem 1rem',
            border: 0,
            margin: 0,
            padding: 0
          }}
        >
          {entityTypes.map(entityType => (
            <label
              key={entityType.code}
              style={{ display: 'flex', alignItems: 'center', gap: '0.375rem' }}
            >
              <input
                type="checkbox"
                checked={draft.entityTypes.includes(entityType.code)}
                onChange={event =>
                  change({
                    entityTypes: event.target.checked
                      ? [...draft.entityTypes, entityType.code]
                      : draft.entityTypes.filter(code => code !== entityType.code)
                  })
                }
              />
              {entityType.label}
            </label>
          ))}
        </fieldset>
      </SettingRow>
      <SettingRow label={t('attributeTypes.allowSeveralEntities')}>
        <Switch
          checked={draft.multiple}
          disabled={editing}
          onCheckedChange={multiple => change({ multiple })}
        />
      </SettingRow>
    </SettingsGrid>
  );
};

export const entityReferenceWidget = defineWidget<Config>({
  Input: ValueField,
  draftFrom: value => ({ kind: 'list', items: asList(value) }),
  valueFrom: (draft, { multiple }) =>
    draft.kind !== 'list' ? undefined : multiple ? draft.items : draft.items[0],
  isEmpty: isEmptyDraft,
  settings: {
    fromConfig: config => ({ entityTypes: config.entity_types, multiple: config.multiple }),
    toConfig: draft => ({ entity_types: draft.entityTypes, multiple: draft.multiple }),
    Component: Settings
  },
  sample: () => ['Fjäll Hood Liner', '']
});
