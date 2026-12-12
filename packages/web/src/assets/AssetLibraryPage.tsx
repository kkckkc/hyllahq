import type {
  Asset,
  AssetKind,
  AssetRightsFilter,
  AssetSort
} from '@hyllahq/api-types/assetsContract';
import { Button } from '@hyllahq/components/Button';
import { Checkbox } from '@hyllahq/components/Checkbox';
import {
  Combobox,
  ComboboxChipsInput,
  ComboboxContent,
  ComboboxItem
} from '@hyllahq/components/Combobox';
import { CloseIcon } from '@hyllahq/components/icons';
import { Input } from '@hyllahq/components/Input';
import { Select, SelectContent, SelectItem, SelectTrigger } from '@hyllahq/components/Select';
import { useToast } from '@hyllahq/components/Toast';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { useCanSomewhere } from '../auth/workspaceAccess';
import { ConfirmDialog } from '../lib/ConfirmDialog';
import { PageHeader } from '../routes/PageHeader';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { assetFileUrl, assetThumbnailUrl } from './assetFiles';
import {
  assetFacts,
  duplicateWarning,
  formatDuration,
  formatSize,
  normalizeTag,
  rightsBadge,
  typeLabel,
  usageText
} from './assetFormat';
import {
  ASSET_PAGE_SIZE,
  type AssetSearch,
  assetsQuery,
  assetTagsQuery,
  useDeleteAsset,
  useDeleteUnused,
  useDismissDuplicate,
  useMergeAsset,
  useReplaceAssetFile,
  useUpdateAsset,
  useUploadAsset
} from './assetQueries';
import { localesQuery } from '../locales/localeQueries';
import { assetRolesQuery, assetUsageQuery } from './entityAssetQueries';
import { RightsPanel } from './RightsPanel';
import styles from './AssetLibraryPage.module.css';

const SEARCH_DELAY_MS = 300;

/** The library filter value for not filtering on missing alt text. */
const ANY_LOCALE = '';

/** The types the server takes, for the file picker. */
export const ACCEPT = '.jpg,.jpeg,.png,.webp,.tif,.tiff,.mp4,.pdf';

const KINDS: { value: AssetKind | undefined; label: string }[] = [
  { value: undefined, label: 'All' },
  { value: 'image', label: 'Images' },
  { value: 'video', label: 'Video' },
  { value: 'document', label: 'Documents' }
];

const ANY_RIGHTS = 'any';

const RIGHTS_CHOICES: { value: AssetRightsFilter | typeof ANY_RIGHTS; label: string }[] = [
  { value: ANY_RIGHTS, label: 'Rights: any' },
  { value: 'expiring', label: 'Expiring soon' },
  { value: 'expired', label: 'Expired' },
  { value: 'unknown', label: 'Unknown rights' }
];

const SORTS: { value: AssetSort; label: string }[] = [
  { value: 'recent', label: 'Recently added' },
  { value: 'largest', label: 'Largest' },
  { value: 'used', label: 'Most used' }
];

const Glyph = ({ size, children }: { size: number; children: ReactNode }) => (
  <svg
    aria-hidden="true"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.5"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    {children}
  </svg>
);

const KindIcon = ({ kind, size }: { kind: AssetKind; size: number }) =>
  kind === 'image' ? (
    <Glyph size={size}>
      <rect x="3" y="3" width="18" height="18" rx="2" />
      <circle cx="9" cy="9" r="2" />
      <path d="m21 15-3.1-3.1a2 2 0 0 0-2.8 0L6 21" />
    </Glyph>
  ) : kind === 'video' ? (
    <Glyph size={size}>
      <path d="M8 5v14l11-7z" fill="currentColor" stroke="none" />
    </Glyph>
  ) : (
    <Glyph size={size}>
      <path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z" />
      <path d="M14 3v6h6" />
      <path d="M8 13h8M8 17h5" />
    </Glyph>
  );

/** The thumbnail of an asset, or the icon of its kind when it has none. */
export const Preview = ({ asset, size }: { asset: Asset; size: 'card' | 'large' }) => {
  const workspace = useWorkspaceId();
  return (
    <span className={styles.preview} data-size={size} data-kind={asset.kind}>
      {asset.has_thumbnail ? (
        <img
          src={`${assetThumbnailUrl(workspace, asset.id)}?v=${encodeURIComponent(asset.updated_at)}`}
          alt=""
          loading="lazy"
          decoding="async"
        />
      ) : (
        <KindIcon kind={asset.kind} size={size === 'card' ? 22 : 36} />
      )}
    </span>
  );
};

const CardBadge = ({ asset }: { asset: Asset }) => {
  const badge = rightsBadge(asset);
  return (
    <>
      {badge !== null && (
        <span className={styles.badge} data-status={badge.status}>
          {badge.text}
        </span>
      )}
      {asset.duplicate_of !== null && (
        <span className={styles.badge} data-status="duplicate">
          Possible duplicate
        </span>
      )}
    </>
  );
};

/** Says that the asset may duplicate another, and lets an editor merge it or dismiss the doubt. */
const DuplicateNotice = ({ asset, canEdit }: { asset: Asset; canEdit: boolean }) => {
  const workspace = useWorkspaceId();
  const merge = useMergeAsset(workspace);
  const dismiss = useDismissDuplicate(workspace);
  const toasts = useToast();
  const [confirming, setConfirming] = useState(false);
  const original = asset.duplicate_of;
  if (original === null) return null;
  return (
    <div className={styles.duplicate} role="note">
      <p>
        <strong>Possible duplicate.</strong>{' '}
        {original.kind === 'exact' ? 'The same file as' : 'Looks like'} {original.name}.
      </p>
      <span className={styles.duplicatePair}>
        <Preview asset={asset} size="card" />
        <Preview asset={{ ...asset, id: original.id }} size="card" />
      </span>
      {canEdit && (
        <div className={styles.duplicateActions}>
          <Button size="sm" onClick={() => setConfirming(true)}>
            Merge into original
          </Button>
          <Button
            size="sm"
            variant="outline"
            tone="neutral"
            disabled={dismiss.isPending}
            onClick={() =>
              dismiss.mutate(asset, {
                onError: error =>
                  toasts.add({ title: 'Could not save', description: errorMessage(error) })
              })
            }
          >
            Not a duplicate
          </Button>
        </div>
      )}
      <ConfirmDialog
        open={confirming}
        title={`Merge ${asset.name} into ${original.name}?`}
        description="Its links to records move to the original, its tags are added to the original, and it is deleted. This cannot be undone."
        error={merge.error ? errorMessage(merge.error) : undefined}
        pending={merge.isPending}
        confirmLabel="Merge"
        onConfirm={() =>
          merge.mutate(
            { id: asset.id, into: original.id },
            {
              onSuccess: () => {
                setConfirming(false);
                toasts.add({ title: `Merged ${asset.name} into ${original.name}` });
              }
            }
          )
        }
        onClose={() => {
          setConfirming(false);
          merge.reset();
        }}
      />
    </div>
  );
};

/** Picks files without showing an input of its own; `open` asks for them. */
export const useFilePicker = (multiple: boolean, onPick: (files: File[]) => void) => {
  const input = useRef<HTMLInputElement>(null);
  const element = (
    <input
      ref={input}
      type="file"
      hidden
      multiple={multiple}
      accept={ACCEPT}
      onChange={event => {
        const files = [...(event.target.files ?? [])];
        event.target.value = '';
        if (files.length > 0) onPick(files);
      }}
    />
  );
  return { element, open: () => input.current?.click() };
};

const TagEditor = ({ asset, canEdit }: { asset: Asset; canEdit: boolean }) => {
  const workspace = useWorkspaceId();
  const update = useUpdateAsset(workspace);
  const toasts = useToast();
  const [typed, setTyped] = useState('');

  const save = (tags: string[]) =>
    update.mutate(
      { id: asset.id, tags },
      {
        onError: error =>
          toasts.add({
            title: 'Could not save the tags',
            description: errorMessage(error)
          })
      }
    );

  const add = () => {
    const tag = normalizeTag(typed);
    setTyped('');
    if (tag !== null && !asset.tags.includes(tag)) save([...asset.tags, tag].sort());
  };

  return (
    <div className={styles.tags}>
      {asset.tags.length === 0 && !canEdit && <span className={styles.muted}>No tags</span>}
      {asset.tags.map(tag => (
        <span key={tag} className={styles.tag}>
          {tag}
          {canEdit && (
            <button
              type="button"
              className={styles.tagRemove}
              aria-label={`Remove tag ${tag}`}
              onClick={() => save(asset.tags.filter(other => other !== tag))}
            >
              <CloseIcon />
            </button>
          )}
        </span>
      ))}
      {canEdit && (
        <Input
          size="sm"
          className={styles.tagInput}
          aria-label="Add a tag"
          placeholder="Add a tag…"
          value={typed}
          onChange={event => setTyped(event.target.value)}
          onKeyDown={event => {
            if (event.key === 'Enter' || event.key === ',') {
              event.preventDefault();
              add();
            }
          }}
          onBlur={add}
        />
      )}
    </div>
  );
};

const NameField = ({ asset }: { asset: Asset }) => {
  const workspace = useWorkspaceId();
  const update = useUpdateAsset(workspace);
  const toasts = useToast();
  const [name, setName] = useState(asset.name);
  useEffect(() => setName(asset.name), [asset.name]);

  const save = () => {
    const trimmed = name.trim();
    if (trimmed === '' || trimmed === asset.name) {
      setName(asset.name);
      return;
    }
    update.mutate(
      { id: asset.id, name: trimmed },
      {
        onError: error => {
          setName(asset.name);
          toasts.add({
            title: 'Could not rename the asset',
            description: errorMessage(error)
          });
        }
      }
    );
  };

  return (
    <Input
      className={styles.nameInput}
      aria-label="File name"
      value={name}
      onChange={event => setName(event.target.value)}
      onBlur={save}
      onKeyDown={event => {
        if (event.key === 'Enter') event.currentTarget.blur();
        if (event.key === 'Escape') setName(asset.name);
      }}
    />
  );
};

/** The records an asset is linked on, by role; those out of the user's reach are only counted. */
const UsedIn = ({ asset }: { asset: Asset }) => {
  const workspace = useWorkspaceId();
  const usage = useQuery(assetUsageQuery(workspace, asset.id));
  const roles = useQuery(assetRolesQuery(workspace));
  if (asset.usage_count === 0) return <p className={styles.muted}>Not linked to any record.</p>;
  if (usage.error) return <p role="alert">{errorMessage(usage.error)}</p>;
  return (
    <>
      <ul className={styles.usage}>
        {usage.data?.items.map(item => (
          <li key={item.link_id}>
            <Link
              to="/$workspace/catalog/$entityTypeId/$entityId"
              params={{
                workspace,
                entityTypeId: item.entity_type_id,
                entityId: item.entity_id
              }}
              search={{ tab: 'assets' }}
            >
              {item.title}
            </Link>
            <span className={styles.muted}>
              {item.level === 0 ? 'Model' : `Variant level ${item.level}`} ·{' '}
              {roles.data?.find(role => role.code === item.role)?.label ?? item.role}
            </span>
          </li>
        ))}
      </ul>
      {(usage.data?.restricted ?? 0) > 0 && (
        <p className={styles.muted}>And {usage.data?.restricted} more on records you cannot see.</p>
      )}
    </>
  );
};

const Details = ({ asset, canEdit }: { asset: Asset; canEdit: boolean }) => {
  const workspace = useWorkspaceId();
  const replace = useReplaceAssetFile(workspace);
  const remove = useDeleteAsset(workspace);
  const toasts = useToast();
  const [confirming, setConfirming] = useState(false);
  const picker = useFilePicker(false, ([file]) => {
    if (file === undefined) return;
    replace.mutate(
      { id: asset.id, file },
      {
        onSuccess: () => toasts.add({ title: `Replaced the file of ${asset.name}` }),
        onError: error =>
          toasts.add({
            title: 'Could not replace the file',
            description: errorMessage(error)
          })
      }
    );
  });

  const facts: [string, string][] = [
    ['Type', typeLabel(asset.content_type)],
    ['Size', formatSize(asset.size)],
    ...(asset.width !== null && asset.height !== null
      ? [['Dimensions', `${asset.width} × ${asset.height} px`] as [string, string]]
      : []),
    ...(asset.duration_ms !== null
      ? [['Duration', formatDuration(asset.duration_ms)] as [string, string]]
      : []),
    [
      'Uploaded',
      new Date(asset.created_at).toLocaleString(undefined, {
        dateStyle: 'medium',
        timeStyle: 'short'
      })
    ],
    ['Uploaded by', asset.created_by?.display_name ?? 'Unknown']
  ];

  return (
    <aside aria-label="Asset details" className={styles.details}>
      <Preview asset={asset} size="large" />
      {canEdit ? <NameField asset={asset} /> : <h2 className={styles.detailsName}>{asset.name}</h2>}
      <DuplicateNotice asset={asset} canEdit={canEdit} />
      <dl className={styles.facts}>
        {facts.map(([term, value]) => (
          <div key={term} className={styles.fact}>
            <dt>{term}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      <div className={styles.block}>
        <span className={styles.label}>Usage rights</span>
        <RightsPanel asset={asset} canEdit={canEdit} />
      </div>
      <div className={styles.block}>
        <span className={styles.label}>Tags</span>
        <TagEditor asset={asset} canEdit={canEdit} />
      </div>
      <div className={styles.block}>
        <span className={styles.label}>Used in</span>
        <UsedIn asset={asset} />
      </div>
      <div className={styles.actions}>
        {canEdit && (
          <Button
            size="sm"
            variant="outline"
            tone="neutral"
            disabled={replace.isPending}
            onClick={picker.open}
          >
            {replace.isPending ? 'Replacing…' : 'Replace file'}
          </Button>
        )}
        <Button
          size="sm"
          variant="outline"
          tone="neutral"
          nativeButton={false}
          render={<a href={assetFileUrl(workspace, asset.id)} download={asset.name} />}
        >
          Download
        </Button>
        {canEdit && (
          <Button
            size="sm"
            variant="ghost"
            tone="danger"
            // A linked asset stays until it is unlinked everywhere
            disabled={asset.usage_count > 0}
            title={asset.usage_count > 0 ? 'Unlink it from every record to delete it' : undefined}
            onClick={() => setConfirming(true)}
          >
            Delete
          </Button>
        )}
      </div>
      {picker.element}
      <ConfirmDialog
        open={confirming}
        title={`Delete ${asset.name}?`}
        description="The asset is deleted and its file removed from storage. This cannot be undone."
        error={remove.error ? errorMessage(remove.error) : undefined}
        pending={remove.isPending}
        confirmLabel="Delete"
        onConfirm={() =>
          remove.mutate(asset, {
            onSuccess: () => {
              setConfirming(false);
              toasts.add({ title: `Deleted ${asset.name}` });
            }
          })
        }
        onClose={() => {
          setConfirming(false);
          remove.reset();
        }}
      />
    </aside>
  );
};

/** The images, videos and documents of the workspace. The URL holds the filters and the page. */
export const AssetLibraryPage = ({
  search,
  onSearchChange
}: {
  search: AssetSearch;
  onSearchChange: (search: AssetSearch) => void;
}) => {
  const workspace = useWorkspaceId();
  const canEdit = useCanSomewhere('data.edit');
  const assets = useQuery(assetsQuery(workspace, search));
  const tags = useQuery(assetTagsQuery(workspace));
  const locales = useQuery(localesQuery(workspace));
  const upload = useUploadAsset(workspace);
  const deleteUnused = useDeleteUnused(workspace);
  const toasts = useToast();
  const [checked, setChecked] = useState<string[]>([]);
  const [confirmingBulk, setConfirmingBulk] = useState(false);
  const [selectedId, setSelectedId] = useState<string | undefined>(undefined);
  const [progress, setProgress] = useState<{
    done: number;
    total: number;
  } | null>(null);

  const q = search.q ?? '';
  const [typed, setTyped] = useState(q);
  useEffect(() => setTyped(q), [q]);
  useEffect(() => {
    if (typed === q) return;
    const timer = setTimeout(
      () =>
        onSearchChange({
          ...search,
          q: typed === '' ? undefined : typed,
          page: undefined
        }),
      SEARCH_DELAY_MS
    );
    return () => clearTimeout(timer);
  }, [typed, q, search, onSearchChange]);

  // One at a time, so that a failure names its file and the others still go through
  const uploadAll = async (files: File[]) => {
    let uploaded = 0;
    setProgress({ done: 0, total: files.length });
    for (const [index, file] of files.entries()) {
      try {
        const asset = await upload.mutateAsync(file);
        uploaded += 1;
        if (files.length === 1) setSelectedId(asset.id);
        const warning = duplicateWarning(asset);
        if (warning) toasts.add(warning);
      } catch (error) {
        toasts.add({
          title: `Could not upload ${file.name}`,
          description: errorMessage(error)
        });
      }
      setProgress({ done: index + 1, total: files.length });
    }
    setProgress(null);
    if (uploaded > 0) {
      toasts.add({
        title: uploaded === 1 ? 'Uploaded 1 file' : `Uploaded ${uploaded} files`
      });
    }
  };
  const picker = useFilePicker(true, files => void uploadAll(files));

  const setFilter = (changes: Partial<AssetSearch>) =>
    onSearchChange({ ...search, ...changes, page: undefined });
  const page = search.page ?? 1;
  const total = assets.data?.total ?? 0;
  const items = assets.data?.items ?? [];
  const selected = items.find(asset => asset.id === selectedId) ?? items[0];
  const filtered =
    search.q !== undefined ||
    search.kind !== undefined ||
    search.tags !== undefined ||
    search.missingAlt !== undefined ||
    search.rights !== undefined ||
    search.usage !== undefined ||
    search.duplicates !== undefined;
  const counts = assets.data?.counts;
  const selecting = canEdit && search.usage === 'unused';
  const checkedHere = items.filter(asset => checked.includes(asset.id));
  const toggleChecked = (id: string) =>
    setChecked(all => (all.includes(id) ? all.filter(other => other !== id) : [...all, id]));
  const altChoices = [
    { value: ANY_LOCALE, label: 'Alt text: any' },
    ...(locales.data ?? [])
      .filter(locale => locale.enabled)
      .map(locale => ({
        value: locale.code,
        label: `Missing alt text in ${locale.code}`
      }))
  ];
  const first = total === 0 ? 0 : (page - 1) * ASSET_PAGE_SIZE + 1;
  const last = Math.min(page * ASSET_PAGE_SIZE, total);
  const goTo = (next: number) => onSearchChange({ ...search, page: next <= 1 ? undefined : next });
  const tagNames = (tags.data ?? []).map(tag => tag.tag);

  return (
    <div className={styles.page}>
      <div className={styles.header}>
        <PageHeader
          eyebrow="Products"
          title="Asset library"
          subtitle={
            assets.data && !filtered
              ? `${total} ${total === 1 ? 'asset' : 'assets'} · every image, video and document`
              : 'Every image, video and document'
          }
        >
          {canEdit && (
            <Button size="sm" disabled={progress !== null} onClick={picker.open}>
              {progress === null
                ? 'Upload'
                : `Uploading ${Math.min(progress.done + 1, progress.total)} of ${progress.total}…`}
            </Button>
          )}
        </PageHeader>
        {picker.element}
      </div>
      <div className={styles.filters}>
        <Input
          className={styles.search}
          type="search"
          aria-label="Search assets"
          placeholder="File name…"
          value={typed}
          onChange={event => setTyped(event.target.value)}
        />
        <fieldset className={styles.kinds}>
          <legend className={styles.visuallyHidden}>Kind</legend>
          {KINDS.map(kind => (
            <button
              key={kind.label}
              type="button"
              className={styles.kind}
              aria-pressed={search.kind === kind.value}
              onClick={() => setFilter({ kind: kind.value })}
            >
              {kind.label}
            </button>
          ))}
        </fieldset>
        <fieldset className={styles.kinds}>
          <legend className={styles.visuallyHidden}>Clean-up</legend>
          <button
            type="button"
            className={styles.kind}
            aria-pressed={search.duplicates === 'possible'}
            onClick={() =>
              setFilter({ duplicates: search.duplicates === 'possible' ? undefined : 'possible' })
            }
          >
            Possible duplicates{counts ? ` (${counts.possible_duplicates})` : ''}
          </button>
          <button
            type="button"
            className={styles.kind}
            aria-pressed={search.usage === 'unused'}
            onClick={() => setFilter({ usage: search.usage === 'unused' ? undefined : 'unused' })}
          >
            Unused{counts ? ` (${counts.unused})` : ''}
          </button>
        </fieldset>
        {altChoices.length > 1 && (
          <Select
            items={altChoices}
            value={search.missingAlt ?? ANY_LOCALE}
            onValueChange={value =>
              setFilter({
                missingAlt: value === ANY_LOCALE ? undefined : String(value)
              })
            }
          >
            <SelectTrigger aria-label="Missing alt text" size="sm" />
            <SelectContent>
              {altChoices.map(choice => (
                <SelectItem key={choice.value} value={choice.value}>
                  {choice.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
        <Select
          items={RIGHTS_CHOICES}
          value={search.rights ?? ANY_RIGHTS}
          onValueChange={value =>
            setFilter({
              rights: value === ANY_RIGHTS ? undefined : (value as AssetRightsFilter)
            })
          }
        >
          <SelectTrigger aria-label="Usage rights" size="sm" />
          <SelectContent>
            {RIGHTS_CHOICES.map(choice => (
              <SelectItem key={choice.value} value={choice.value}>
                {choice.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {tagNames.length > 0 && (
          <Combobox
            items={tagNames}
            multiple
            value={search.tags ?? []}
            onValueChange={(value: string[]) =>
              setFilter({ tags: value.length === 0 ? undefined : value })
            }
          >
            <ComboboxChipsInput
              className={styles.tagFilter}
              size="sm"
              aria-label="Tags"
              placeholder={search.tags ? '' : 'Tags…'}
            />
            <ComboboxContent emptyMessage="No such tag">
              {(tag: string) => (
                <ComboboxItem key={tag} value={tag}>
                  {tag}
                </ComboboxItem>
              )}
            </ComboboxContent>
          </Combobox>
        )}
        <span className={styles.spacer} />
        <Select
          items={SORTS}
          value={search.sort ?? 'recent'}
          onValueChange={value =>
            setFilter({
              sort: value === 'recent' ? undefined : (value as AssetSort)
            })
          }
        >
          <SelectTrigger aria-label="Sort" size="sm" />
          <SelectContent>
            {SORTS.map(sort => (
              <SelectItem key={sort.value} value={sort.value}>
                {sort.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className={styles.body}>
        <section aria-label="Assets" className={styles.list}>
          {assets.error && <p role="alert">{errorMessage(assets.error)}</p>}
          {assets.data && items.length === 0 && (
            <p className={styles.empty}>
              {filtered
                ? 'No assets match these filters.'
                : canEdit
                  ? 'No assets yet. Upload images, videos and documents to start the library.'
                  : 'No assets yet.'}
            </p>
          )}
          {selecting && items.length > 0 && (
            <div className={styles.bulk}>
              <Checkbox
                checked={checkedHere.length === items.length}
                indeterminate={checkedHere.length > 0 && checkedHere.length < items.length}
                onCheckedChange={all => setChecked(all ? items.map(asset => asset.id) : [])}
              >
                Select all on this page
              </Checkbox>
              <Button
                size="sm"
                tone="danger"
                disabled={checkedHere.length === 0}
                onClick={() => setConfirmingBulk(true)}
              >
                {checkedHere.length === 0
                  ? 'Delete selected'
                  : `Delete ${checkedHere.length} selected`}
              </Button>
            </div>
          )}
          <div className={styles.grid}>
            {items.map(asset => (
              <div key={asset.id} className={styles.cardWrap}>
                <button
                  type="button"
                  className={styles.card}
                  aria-pressed={asset === selected}
                  aria-label={`${asset.name}, ${assetFacts(asset)}`}
                  onClick={() => setSelectedId(asset.id)}
                >
                  <Preview asset={asset} size="card" />
                  <span className={styles.cardName}>{asset.name}</span>
                  <span className={styles.cardFacts}>
                    {assetFacts(asset)}
                    {asset.usage_count > 0 && ` · ${usageText(asset.usage_count)}`}
                  </span>
                  <CardBadge asset={asset} />
                </button>
                {selecting && (
                  <Checkbox
                    className={styles.select}
                    aria-label={`Select ${asset.name}`}
                    checked={checked.includes(asset.id)}
                    onCheckedChange={() => toggleChecked(asset.id)}
                  />
                )}
              </div>
            ))}
          </div>
          {total > ASSET_PAGE_SIZE && (
            <div className={styles.pager}>
              <span className={styles.muted}>
                {first}-{last} of {total}
              </span>
              <Button
                variant="ghost"
                tone="neutral"
                size="sm"
                disabled={page <= 1}
                onClick={() => goTo(page - 1)}
              >
                Previous
              </Button>
              <Button
                variant="ghost"
                tone="neutral"
                size="sm"
                disabled={last >= total}
                onClick={() => goTo(page + 1)}
              >
                Next
              </Button>
            </div>
          )}
        </section>
        {selected && <Details key={selected.id} asset={selected} canEdit={canEdit} />}
      </div>
      <ConfirmDialog
        open={confirmingBulk}
        title={`Delete ${checkedHere.length} unused ${checkedHere.length === 1 ? 'asset' : 'assets'}?`}
        description="The assets are deleted and their files removed from storage. This cannot be undone."
        error={deleteUnused.error ? errorMessage(deleteUnused.error) : undefined}
        pending={deleteUnused.isPending}
        confirmLabel="Delete"
        onConfirm={() =>
          deleteUnused.mutate(
            checkedHere.map(asset => asset.id),
            {
              onSuccess: result => {
                setConfirmingBulk(false);
                setChecked([]);
                toasts.add({
                  title: `Deleted ${result.deleted.length} ${result.deleted.length === 1 ? 'asset' : 'assets'}`,
                  ...(result.skipped.length > 0
                    ? { description: `${result.skipped.length} were linked or gone, and kept.` }
                    : {})
                });
              }
            }
          )
        }
        onClose={() => {
          setConfirmingBulk(false);
          deleteUnused.reset();
        }}
      />
    </div>
  );
};
