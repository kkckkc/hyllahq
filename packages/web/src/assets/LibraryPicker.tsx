import type { Asset } from '@hyllahq/api-types/assetsContract';
import { Field, FieldLabel } from '@hyllahq/components/Field';
import { Input } from '@hyllahq/components/Input';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import dialogStyles from '../attributes/AttributeDialog.module.css';
import { errorMessage } from '../attributes/attributeQueries';
import { t } from '../i18n/i18n';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { Preview } from './AssetPreview';
import { assetsQuery } from './assetQueries';
import styles from './EntityAssetsPanel.module.css';

const SEARCH_DELAY_MS = 300;

/** Picks assets from the library, by name. */
export const LibraryPicker = ({
  picked,
  onToggle
}: {
  picked: ReadonlySet<string>;
  onToggle: (asset: Asset) => void;
}) => {
  const workspace = useWorkspaceId();
  const [typed, setTyped] = useState('');
  const [search, setSearch] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => setSearch(typed.trim()), SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [typed]);
  const list = useQuery(assetsQuery(workspace, search === '' ? {} : { q: search }));
  const items = list.data?.items ?? [];
  const total = list.data?.total ?? 0;
  return (
    <div className={styles.libraryPicker}>
      {/* A field of its own, as the picker may be opened from within another one */}
      <Field>
        <FieldLabel>{t('assets.library')}</FieldLabel>
        <Input
          type="search"
          autoComplete="off"
          spellCheck={false}
          placeholder={t('assets.searchByFileName')}
          value={typed}
          onChange={event => setTyped(event.target.value)}
          // Enter must not submit a surrounding form
          onKeyDown={event => event.key === 'Enter' && event.preventDefault()}
        />
      </Field>
      {list.error ? (
        <p className={dialogStyles.error} role="alert">
          {errorMessage(list.error)}
        </p>
      ) : items.length === 0 && !list.isPending ? (
        <p className={styles.empty} role="status">
          {t('assets.noAssetsMatch')}
        </p>
      ) : (
        <ul className={styles.picker}>
          {items.map(asset => (
            <li key={asset.id}>
              <button
                type="button"
                className={styles.pick}
                aria-pressed={picked.has(asset.id)}
                onClick={() => onToggle(asset)}
              >
                <Preview asset={asset} size="card" />
                <span className={styles.pickName} title={asset.name}>
                  {asset.name}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {total > items.length && items.length > 0 && (
        <p className={styles.pickerMore}>
          {t('assets.firstShown', { shown: items.length, total })}
        </p>
      )}
    </div>
  );
};
