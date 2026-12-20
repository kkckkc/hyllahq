import { ASSET_CONTENT_TYPES, type AssetKind } from '@hyllahq/api-types/assetsContract';
import type { Dam, DamAssetItem } from '@hyllahq/api-types/damContract';
import { Button } from '@hyllahq/components/Button';
import { Input } from '@hyllahq/components/Input';
import { Select, SelectContent, SelectItem, SelectTrigger } from '@hyllahq/components/Select';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import dialogStyles from '../attributes/AttributeDialog.module.css';
import { errorMessage } from '../attributes/attributeQueries';
import { t } from '../i18n/i18n';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { damPreviewUrl } from './assetFiles';
import { formatSize, typeLabel } from './assetFormat';
import { damSearchQuery, damsQuery } from './damQueries';
import styles from './EntityAssetsPanel.module.css';

const SEARCH_DELAY_MS = 300;

export type DamChoice = DamAssetItem & { connector: string };

export const damChoiceKey = (choice: { connector: string; external_id: string }) =>
  `${choice.connector}:${choice.external_id}`;

/** The kind of asset a DAM asset becomes; null when it is of a type assets cannot have. */
export const kindOfDamAsset = (item: DamAssetItem): AssetKind | null =>
  (ASSET_CONTENT_TYPES as Record<string, AssetKind>)[item.content_type] ?? null;

/** What to say when another asset was used for the one chosen, as it has the same file. */
export const reusedNotice = (choice: DamChoice, asset: { name: string; reused: boolean }) =>
  asset.reused && asset.name !== choice.name
    ? { title: t('assets.sameFileWasUsed', { file: choice.name, asset: asset.name }) }
    : null;

const DamPreview = ({ dam, item }: { dam: Dam; item: DamAssetItem }) => {
  const workspace = useWorkspaceId();
  const [failed, setFailed] = useState(false);
  if (!dam.preview || failed) {
    return <span className={styles.damType}>{typeLabel(item.content_type)}</span>;
  }
  return (
    <img
      className={styles.damImage}
      src={damPreviewUrl(workspace, dam.code, item.external_id)}
      alt=""
      loading="lazy"
      onError={() => setFailed(true)}
    />
  );
};

/** Searches the connected DAMs, one at a time. */
export const DamPicker = ({
  picked,
  onToggle
}: {
  /** The keys of the chosen ones, from `damChoiceKey` */
  picked: ReadonlySet<string>;
  onToggle: (choice: DamChoice) => void;
}) => {
  const workspace = useWorkspaceId();
  const dams = useQuery(damsQuery(workspace));
  const [chosen, setChosen] = useState<string | null>(null);
  const dam = dams.data?.find(one => one.code === chosen) ?? dams.data?.[0];
  const [typed, setTyped] = useState('');
  const [search, setSearch] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => setSearch(typed.trim()), SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [typed]);
  const results = useInfiniteQuery({
    ...damSearchQuery(workspace, dam?.code ?? '', search),
    enabled: dam !== undefined
  });
  const items = results.data?.pages.flatMap(page => page.items) ?? [];
  const damItems = (dams.data ?? []).map(one => ({ value: one.code, label: one.label }));
  const error = dams.error ?? results.error;

  return (
    <div>
      {damItems.length > 1 && (
        <Select
          items={damItems}
          value={dam?.code ?? null}
          onValueChange={value => setChosen(String(value))}
        >
          <SelectTrigger size="sm" aria-label={t('assets.dam')} />
          <SelectContent>
            {damItems.map(one => (
              <SelectItem key={one.value} value={one.value}>
                {one.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
      <label className={styles.blockLabel} htmlFor="dam-search">
        {dam?.label ?? t('assets.dam')}
      </label>
      <Input
        id="dam-search"
        type="search"
        placeholder={t('assets.searchTheDam')}
        value={typed}
        onChange={event => setTyped(event.target.value)}
      />
      {error ? (
        <p className={dialogStyles.error} role="alert">
          {errorMessage(error)}
        </p>
      ) : items.length === 0 && !results.isPending ? (
        <p className={styles.empty}>{t('assets.noAssetsMatch')}</p>
      ) : (
        <ul className={styles.picker}>
          {dam !== undefined &&
            items.map(item => {
              const choice = { ...item, connector: dam.code };
              return (
                <li key={item.external_id}>
                  <button
                    type="button"
                    className={styles.pick}
                    aria-pressed={picked.has(damChoiceKey(choice))}
                    disabled={kindOfDamAsset(item) === null}
                    onClick={() => onToggle(choice)}
                  >
                    <DamPreview dam={dam} item={item} />
                    <span className={styles.pickName} title={item.name}>
                      {item.name}
                    </span>
                    <span className={styles.rowStatus}>
                      {item.asset_id !== null ? t('assets.inTheLibrary') : formatSize(item.size)}
                    </span>
                  </button>
                </li>
              );
            })}
        </ul>
      )}
      {results.hasNextPage && (
        <Button
          type="button"
          size="sm"
          variant="outline"
          tone="neutral"
          disabled={results.isFetchingNextPage}
          onClick={() => void results.fetchNextPage()}
        >
          {t('assets.showMore')}
        </Button>
      )}
    </div>
  );
};
