import { format, t } from '../i18n/i18n';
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
import { CloseIcon, FilterIcon, MoreIcon, PlusIcon, SidebarIcon } from '@hyllahq/components/icons';
import { Input } from '@hyllahq/components/Input';
import {
  Menu,
  MenuCheckboxItem,
  MenuContent,
  MenuItem,
  MenuTrigger
} from '@hyllahq/components/Menu';
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from '@hyllahq/components/Popover';
import { SegmentedControl } from '@hyllahq/components/SegmentedControl';
import { Select, SelectContent, SelectItem, SelectTrigger } from '@hyllahq/components/Select';
import { useToast } from '@hyllahq/components/Toast';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { type ReactNode, useEffect, useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { useCanSomewhere } from '../auth/workspaceAccess';
import { ConfirmDialog } from '../lib/ConfirmDialog';
import { PageBar } from '../routes/PageBar';
import { PageHeader } from '../routes/PageHeader';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { assetFileUrl, assetThumbnailUrl } from './assetFiles';
import { RightsPanel } from './RightsPanel';
import { useAltLocales } from './altLocales';
import { useFilePicker } from './useFilePicker';
import { BulkLinkDialog } from './BulkLinkDialog';
import { DefaultAltText } from './DefaultAltText';
import { DamPickerDialog } from './DamPickerDialog';
import { damsQuery } from './damQueries';
import { AssetTagSuggestions, SuggestTagsButton } from '../ai/AssetTagSuggestions';
import { aiStatusQuery, useSuggestTagsMany } from '../ai/aiQueries';
import {
  assetFacts,
  duplicateWarning,
  formatDuration,
  formatSize,
  normalizeTag,
  rightsBadge,
  SOURCE_LABELS,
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
import styles from './AssetLibraryPage.module.css';

const SEARCH_DELAY_MS = 300;

/** The library filter value for not filtering on missing alt text. */
const ANY_LOCALE = '';

/** The types the server takes, for the file picker. */
const ALL_KINDS = 'all';

const KINDS: { value: AssetKind | typeof ALL_KINDS; label: string }[] = [
  {
    value: ALL_KINDS,
    get label() {
      return t('common.all');
    }
  },
  {
    value: 'image',
    get label() {
      return t('assets.images');
    }
  },
  {
    value: 'video',
    get label() {
      return t('assets.videos');
    }
  },
  {
    value: 'document',
    get label() {
      return t('common.documents');
    }
  }
];

const ANY_RIGHTS = 'any';

const RIGHTS_CHOICES: { value: AssetRightsFilter | typeof ANY_RIGHTS; label: string }[] = [
  {
    value: ANY_RIGHTS,
    get label() {
      return t('assets.rightsAny');
    }
  },
  {
    value: 'expiring',
    get label() {
      return t('assets.expiringSoon');
    }
  },
  {
    value: 'expired',
    get label() {
      return t('common.expired');
    }
  },
  {
    value: 'unknown',
    get label() {
      return t('assets.unknownRights');
    }
  }
];

const SORTS: { value: AssetSort; label: string }[] = [
  {
    value: 'recent',
    get label() {
      return t('assets.recentlyAdded');
    }
  },
  {
    value: 'largest',
    get label() {
      return t('assets.largest');
    }
  },
  {
    value: 'used',
    get label() {
      return t('assets.mostUsed');
    }
  }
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
  const src = `${assetThumbnailUrl(workspace, asset.id)}?v=${encodeURIComponent(asset.updated_at)}`;
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  return (
    <span className={styles.preview} data-size={size} data-kind={asset.kind}>
      {asset.has_thumbnail && failedSrc !== src ? (
        <img src={src} alt="" loading="lazy" decoding="async" onError={() => setFailedSrc(src)} />
      ) : (
        <KindIcon kind={asset.kind} size={size === 'card' ? 22 : 36} />
      )}
    </span>
  );
};

/** The formats a browser shows as they are; others (TIFF) go by their thumbnail. */
const SHOWN_AS_IS = new Set(['image/jpeg', 'image/png', 'image/webp']);
/** Larger originals would be slow to load for a preview; the thumbnail stands in. */
const LARGEST_SHOWN_AS_IS = 15 * 1024 * 1024;

/**
 * The preview at the top of the details: the image itself where a browser can show it, so that it
 * stays sharp at this size, and otherwise the thumbnail.
 */
const DetailsPreview = ({ asset }: { asset: Asset }) => {
  const workspace = useWorkspaceId();
  const [failed, setFailed] = useState(false);
  const original =
    asset.kind === 'image' &&
    asset.dam === null &&
    SHOWN_AS_IS.has(asset.content_type) &&
    asset.size <= LARGEST_SHOWN_AS_IS;
  if (!original || failed) return <Preview asset={asset} size="large" />;
  return (
    <span className={styles.preview} data-size="large" data-kind={asset.kind}>
      <img
        src={`${assetFileUrl(workspace, asset.id)}?v=${encodeURIComponent(asset.updated_at)}`}
        alt=""
        decoding="async"
        onError={() => setFailed(true)}
      />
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
          {t('assets.possibleDuplicate')}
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
        <strong>{t('assets.possibleDuplicate2')}</strong>{' '}
        {original.kind === 'exact' ? t('assets.theSameFileAs') : t('assets.looksLike')}{' '}
        {original.name}.
      </p>
      <span className={styles.duplicatePair}>
        <Preview asset={asset} size="card" />
        <Preview asset={{ ...asset, id: original.id }} size="card" />
      </span>
      {canEdit && (
        <div className={styles.duplicateActions}>
          <Button size="sm" onClick={() => setConfirming(true)}>
            {t('assets.mergeIntoOriginal')}
          </Button>
          <Button
            size="sm"
            variant="outline"
            tone="neutral"
            disabled={dismiss.isPending}
            onClick={() =>
              dismiss.mutate(asset, {
                onError: error =>
                  toasts.add({ title: t('assets.couldNotSave'), description: errorMessage(error) })
              })
            }
          >
            {t('assets.notADuplicate')}
          </Button>
        </div>
      )}
      <ConfirmDialog
        open={confirming}
        title={t('assets.mergeInto', { asset: asset.name, original: original.name })}
        description={t('assets.itsLinksToRecordsMove')}
        error={merge.error ? errorMessage(merge.error) : undefined}
        pending={merge.isPending}
        confirmLabel={t('assets.merge')}
        onConfirm={() =>
          merge.mutate(
            { id: asset.id, into: original.id },
            {
              onSuccess: () => {
                setConfirming(false);
                toasts.add({
                  title: t('assets.mergedInto', { asset: asset.name, original: original.name })
                });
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
            title: t('assets.couldNotSaveTheTags'),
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
      {asset.tags.length === 0 && !canEdit && (
        <span className={styles.muted}>{t('assets.noTags')}</span>
      )}
      {asset.tags.map(tag => (
        <span key={tag} className={styles.tag}>
          {tag}
          {canEdit && (
            <button
              type="button"
              className={styles.tagRemove}
              aria-label={t('assets.removeTag', { tag })}
              onClick={() => save(asset.tags.filter(other => other !== tag))}
            >
              <CloseIcon />
            </button>
          )}
        </span>
      ))}
      {canEdit && (
        <div className={styles.tagAdd}>
          <Input
            size="sm"
            aria-label={t('assets.addATag')}
            placeholder={t('assets.addATag2')}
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
          <SuggestTagsButton asset={asset} canEdit={canEdit} />
        </div>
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
            title: t('assets.couldNotRenameTheAsset'),
            description: errorMessage(error)
          });
        }
      }
    );
  };

  return (
    <Input
      className={styles.nameInput}
      aria-label={t('assets.fileName')}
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
  const unused = asset.usage_count === 0;
  return (
    <section className={styles.usedIn}>
      <h3 className={styles.usedInTitle}>
        {unused ? t('assets.usage') : t('assets.usedBy', { count: asset.usage_count })}
      </h3>
      {unused && <p className={styles.muted}>{t('assets.notLinkedToAnyRecord')}</p>}
      {!unused && usage.error && <p role="alert">{errorMessage(usage.error)}</p>}
      {!unused && (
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
                className={styles.usageLink}
              >
                <span className={styles.usageText}>
                  <span className={styles.usageTitle}>{item.title}</span>
                  <span className={styles.muted}>
                    {item.level === 0
                      ? t('common.model')
                      : t('assets.variantLevel', { level: item.level })}
                  </span>
                </span>
                <span className={styles.usageRole}>
                  {roles.data?.find(role => role.code === item.role)?.label ?? item.role}
                </span>
              </Link>
            </li>
          ))}
          {(usage.data?.restricted ?? 0) > 0 && (
            <li className={styles.muted}>
              {t('assets.andMoreOnRecordsYou', { restricted: usage.data?.restricted })}
            </li>
          )}
        </ul>
      )}
    </section>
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
        onSuccess: () =>
          toasts.add({ title: t('assets.replacedTheFileOf', { asset: asset.name }) }),
        onError: error =>
          toasts.add({
            title: t('assets.couldNotReplaceTheFile'),
            description: errorMessage(error)
          })
      }
    );
  });

  const facts: [string, string][] = [
    [t('common.type'), typeLabel(asset.content_type)],
    [t('assets.size'), formatSize(asset.size)],
    ...(asset.width !== null && asset.height !== null
      ? [[t('assets.dimensions'), `${asset.width} × ${asset.height} px`] as [string, string]]
      : []),
    ...(asset.duration_ms !== null
      ? [[t('assets.duration'), formatDuration(asset.duration_ms)] as [string, string]]
      : []),
    ...(asset.dam
      ? ([
          [t('assets.dam'), asset.dam.label],
          [t('assets.lastSynced'), format().dateTime(asset.dam.synced_at)]
        ] as [string, string][])
      : []),
    [t('common.source'), SOURCE_LABELS[asset.source]],
    [
      asset.dam ? t('assets.linked') : t('assets.sourceUploaded'),
      format().dateTime(asset.created_at)
    ],
    [
      asset.dam ? t('assets.linkedBy') : t('assets.uploadedBy'),
      asset.created_by?.display_name ?? t('common.unknown')
    ]
  ];

  return (
    <aside aria-label={t('assets.assetDetails')} className={styles.details}>
      <DetailsPreview asset={asset} />
      {canEdit && !asset.dam ? (
        <NameField asset={asset} />
      ) : (
        <h2 className={styles.detailsName}>{asset.name}</h2>
      )}
      {asset.dam?.missing && (
        <p className={styles.damProblem} role="alert">
          {t('assets.missingFromTheDam')}
        </p>
      )}
      {asset.dam?.error && (
        <p className={styles.damProblem} role="alert">
          {t('assets.couldNotSync', { reason: asset.dam.error })}
        </p>
      )}
      <DuplicateNotice asset={asset} canEdit={canEdit} />
      <dl className={styles.facts}>
        {facts.map(([term, value]) => (
          <div key={term} className={styles.fact}>
            <dt>{term}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      {/* The rights of a linked asset are kept in its DAM */}
      <RightsPanel asset={asset} canEdit={canEdit && !asset.dam} />
      {asset.kind === 'image' && (
        <div className={styles.factRow}>
          <span className={styles.label}>{t('assets.defaultAltText')}</span>
          <DefaultAltText asset={asset} canEdit={canEdit} />
        </div>
      )}
      <div className={styles.factRow}>
        <span className={styles.label}>{t('assets.tags')}</span>
        <div className={styles.block}>
          <TagEditor asset={asset} canEdit={canEdit} />
          <AssetTagSuggestions asset={asset} />
        </div>
      </div>
      <UsedIn asset={asset} />
      <div className={styles.actions}>
        {canEdit && !asset.dam && (
          <Button
            size="sm"
            variant="outline"
            tone="neutral"
            disabled={replace.isPending}
            onClick={picker.open}
          >
            {replace.isPending ? t('assets.replacing') : t('common.replaceFile')}
          </Button>
        )}
        <Button
          size="sm"
          variant="outline"
          tone="neutral"
          nativeButton={false}
          render={<a href={assetFileUrl(workspace, asset.id)} download={asset.name} />}
        >
          {t('assets.download')}
        </Button>
        {canEdit && (
          <Button
            size="sm"
            variant="ghost"
            tone="danger"
            // A linked asset stays until it is unlinked everywhere
            disabled={asset.usage_count > 0}
            title={asset.usage_count > 0 ? t('assets.unlinkItFromEveryRecord') : undefined}
            onClick={() => setConfirming(true)}
          >
            {t('common.delete')}
          </Button>
        )}
      </div>
      {picker.element}
      <ConfirmDialog
        open={confirming}
        title={t('assets.delete2', { asset: asset.name })}
        description={t(asset.dam ? 'assets.theLinkIsRemoved' : 'assets.theAssetIsDeletedAnd')}
        error={remove.error ? errorMessage(remove.error) : undefined}
        pending={remove.isPending}
        confirmLabel={t('common.delete')}
        onConfirm={() =>
          remove.mutate(asset, {
            onSuccess: () => {
              setConfirming(false);
              toasts.add({ title: t('assets.deleted', { asset: asset.name }) });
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
  const hasDam = (useQuery({ ...damsQuery(workspace), enabled: canEdit }).data?.length ?? 0) > 0;
  const [linkingDam, setLinkingDam] = useState(false);
  const toasts = useToast();
  const [checked, setChecked] = useState<string[]>([]);
  const suggestTags = useSuggestTagsMany();
  const [confirmingBulk, setConfirmingBulk] = useState(false);
  const [bulkLinking, setBulkLinking] = useState(false);
  const [filtersDocked, setFiltersDocked] = useState(false);
  const [filtersPopup, setFiltersPopup] = useState(false);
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
          title: t('assets.couldNotUpload', { file: file.name }),
          description: errorMessage(error)
        });
      }
      setProgress({ done: index + 1, total: files.length });
    }
    setProgress(null);
    if (uploaded > 0) {
      toasts.add({
        title: t('assets.uploadedFiles', { count: uploaded })
      });
    }
  };
  const picker = useFilePicker(true, files => void uploadAll(files));
  const altLocales = useAltLocales();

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
  // The search is in the bar, the kind above the grid; the rest is in the sidebar
  const filterCount = [
    search.tags,
    search.missingAlt,
    search.rights,
    search.usage,
    search.duplicates
  ].filter(value => value !== undefined).length;
  const clearFilters = () =>
    onSearchChange({
      ...search,
      tags: undefined,
      missingAlt: undefined,
      rights: undefined,
      usage: undefined,
      duplicates: undefined,
      page: undefined
    });
  const counts = assets.data?.counts;
  const canTag = (useQuery(aiStatusQuery(workspace)).data?.providers ?? []).some(
    provider => provider.extracts
  );
  // Assets are selected to delete unused ones, and to suggest tags for images
  const deleting = search.usage === 'unused';
  const selecting = canEdit && (deleting || canTag);
  const checkedHere = items.filter(asset => checked.includes(asset.id));
  const toggleChecked = (id: string) =>
    setChecked(all => (all.includes(id) ? all.filter(other => other !== id) : [...all, id]));
  const altChoices = [
    { value: ANY_LOCALE, label: t('assets.altTextAny') },
    ...(locales.data ?? [])
      .filter(locale => locale.enabled)
      .map(locale => ({
        value: locale.code,
        label: t('assets.missingAltTextIn', { locale: locale.code })
      }))
  ];
  const first = total === 0 ? 0 : (page - 1) * ASSET_PAGE_SIZE + 1;
  const last = Math.min(page * ASSET_PAGE_SIZE, total);
  const goTo = (next: number) => onSearchChange({ ...search, page: next <= 1 ? undefined : next });
  const tagNames = (tags.data ?? []).map(tag => tag.tag);

  const filterFields = (
    <>
      <fieldset className={styles.kinds}>
        <legend className={styles.visuallyHidden}>{t('assets.cleanUp')}</legend>
        <button
          type="button"
          className={styles.kind}
          aria-pressed={search.duplicates === 'possible'}
          onClick={() =>
            setFilter({
              duplicates: search.duplicates === 'possible' ? undefined : 'possible'
            })
          }
        >
          {t('assets.possibleDuplicates')}
          {counts ? ` (${counts.possible_duplicates})` : ''}
        </button>
        <button
          type="button"
          className={styles.kind}
          aria-pressed={search.usage === 'unused'}
          onClick={() => setFilter({ usage: search.usage === 'unused' ? undefined : 'unused' })}
        >
          {t('assets.unused')}
          {counts ? ` (${counts.unused})` : ''}
        </button>
      </fieldset>
      {altChoices.length > 1 && (
        <div className={styles.block}>
          <span className={styles.label}>{t('assets.missingAltText')}</span>
          <Select
            items={altChoices}
            value={search.missingAlt ?? ANY_LOCALE}
            onValueChange={value =>
              setFilter({
                missingAlt: value === ANY_LOCALE ? undefined : String(value)
              })
            }
          >
            <SelectTrigger aria-label={t('assets.missingAltText')} size="sm" />
            <SelectContent>
              {altChoices.map(choice => (
                <SelectItem key={choice.value} value={choice.value}>
                  {choice.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}
      <div className={styles.block}>
        <span className={styles.label}>{t('assets.usageRights')}</span>
        <Select
          items={RIGHTS_CHOICES}
          value={search.rights ?? ANY_RIGHTS}
          onValueChange={value =>
            setFilter({
              rights: value === ANY_RIGHTS ? undefined : (value as AssetRightsFilter)
            })
          }
        >
          <SelectTrigger aria-label={t('assets.usageRights')} size="sm" />
          <SelectContent>
            {RIGHTS_CHOICES.map(choice => (
              <SelectItem key={choice.value} value={choice.value}>
                {choice.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      {tagNames.length > 0 && (
        <div className={styles.block}>
          <span className={styles.label}>{t('assets.tags')}</span>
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
              aria-label={t('assets.tags')}
              placeholder={search.tags ? '' : t('assets.tags2')}
            />
            <ComboboxContent emptyMessage={t('assets.noSuchTag')}>
              {(tag: string) => (
                <ComboboxItem key={tag} value={tag}>
                  {tag}
                </ComboboxItem>
              )}
            </ComboboxContent>
          </Combobox>
        </div>
      )}
      <div className={styles.block}>
        <span className={styles.label}>{t('assets.sort')}</span>
        <Select
          items={SORTS}
          value={search.sort ?? 'recent'}
          onValueChange={value =>
            setFilter({
              sort: value === 'recent' ? undefined : (value as AssetSort)
            })
          }
        >
          <SelectTrigger aria-label={t('assets.sort')} size="sm" />
          <SelectContent>
            {SORTS.map(sort => (
              <SelectItem key={sort.value} value={sort.value}>
                {sort.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
    </>
  );

  return (
    <div className={styles.page}>
      <PageBar
        start={
          !filtersDocked && (
            <Popover open={filtersPopup} onOpenChange={setFiltersPopup}>
              <PopoverTrigger render={<Button variant="outline" tone="neutral" />}>
                <FilterIcon />
                {t('catalog.filters')}
                {filterCount > 0 && <span className={styles.badge}>{filterCount}</span>}
              </PopoverTrigger>
              <PopoverContent size="lg" align="start" className={styles.popup}>
                <div className={styles.popupHead}>
                  <PopoverTitle>{t('catalog.filters')}</PopoverTitle>
                  <button
                    type="button"
                    className={styles.clearFilters}
                    disabled={!filtered}
                    onClick={clearFilters}
                  >
                    {t('common.clearFilters')}
                  </button>
                  <button
                    type="button"
                    className={styles.dock}
                    aria-label={t('assets.dockFilters')}
                    title={t('assets.dockFilters')}
                    onClick={() => {
                      setFiltersPopup(false);
                      setFiltersDocked(true);
                    }}
                  >
                    <SidebarIcon />
                  </button>
                </div>
                {filterFields}
              </PopoverContent>
            </Popover>
          )
        }
        search={
          <Input
            type="search"
            aria-label={t('assets.searchAssets')}
            placeholder={t('assets.fileName2')}
            value={typed}
            onChange={event => setTyped(event.target.value)}
          />
        }
      >
        {altLocales?.current && (
          <Select
            items={altLocales.locales.map(item => ({ value: item.code, label: item.label }))}
            value={altLocales.current}
            onValueChange={value => altLocales.pick(String(value))}
          >
            <SelectTrigger aria-label={t('common.locale')} label={t('common.locale')} />
            <SelectContent>
              {altLocales.locales.map(item => (
                <SelectItem key={item.code} value={item.code}>
                  {item.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
      </PageBar>
      <div className={styles.columns}>
        {filtersDocked && (
          <aside aria-label={t('catalog.filters')} className={styles.side}>
            <div className={styles.sideHead}>
              <span className={styles.sideTitle}>{t('catalog.filters')}</span>
              <button
                type="button"
                className={styles.clearFilters}
                disabled={!filtered}
                onClick={clearFilters}
              >
                {t('common.clearFilters')}
              </button>
              <button
                type="button"
                className={styles.hide}
                aria-label={t('catalog.hideFilters')}
                onClick={() => setFiltersDocked(false)}
              >
                <CloseIcon />
              </button>
            </div>
            {filterFields}
          </aside>
        )}
        <div className={styles.main}>
          <div className={styles.header}>
            <PageHeader
              eyebrow={t('assets.products')}
              title={t('assets.assetLibrary')}
              subtitle={
                assets.data && !filtered
                  ? t('assets.assetsInLibrary', { count: total })
                  : t('assets.everyImageVideoAndDocument')
              }
            >
              {canEdit && (
                <Button disabled={progress !== null} onClick={picker.open}>
                  <PlusIcon />
                  {progress === null
                    ? t('common.upload')
                    : t('assets.uploadingOf', {
                        min: Math.min(progress.done + 1, progress.total),
                        total: progress.total
                      })}
                </Button>
              )}
              {canEdit && (
                <Menu>
                  <MenuTrigger
                    render={
                      <Button
                        variant="outline"
                        tone="neutral"
                        aria-label={t('common.moreActions')}
                      />
                    }
                  >
                    <MoreIcon />
                  </MenuTrigger>
                  <MenuContent align="end">
                    {selecting && items.length > 0 && (
                      <MenuCheckboxItem
                        checked={checkedHere.length === items.length}
                        onCheckedChange={all => setChecked(all ? items.map(asset => asset.id) : [])}
                      >
                        {t('common.selectAllOnThisPage')}
                      </MenuCheckboxItem>
                    )}
                    {selecting && canTag && items.length > 0 && (
                      <MenuItem
                        disabled={
                          !checkedHere.some(asset => asset.kind === 'image') ||
                          suggestTags.isPending
                        }
                        onClick={() =>
                          suggestTags.mutate(
                            checkedHere.map(asset => asset.id),
                            {
                              onSuccess: run => {
                                setChecked([]);
                                toasts.add({ title: t('ai.taggingStarted', { name: run.name }) });
                              },
                              onError: error =>
                                toasts.add({
                                  title: t('ai.couldNotSuggestTags'),
                                  description: errorMessage(error),
                                  type: 'danger'
                                })
                            }
                          )
                        }
                      >
                        {t('ai.suggestTags')}
                      </MenuItem>
                    )}
                    <MenuItem onClick={() => setBulkLinking(true)}>
                      {t('assets.bulkButton')}
                    </MenuItem>
                    {hasDam && (
                      <MenuItem onClick={() => setLinkingDam(true)}>
                        {t('assets.linkFromDam')}
                      </MenuItem>
                    )}
                  </MenuContent>
                </Menu>
              )}
            </PageHeader>
            {picker.element}
            {bulkLinking && <BulkLinkDialog onClose={() => setBulkLinking(false)} />}
            {linkingDam && (
              <DamPickerDialog
                onLinked={asset => setSelectedId(asset.id)}
                onClose={() => setLinkingDam(false)}
              />
            )}
          </div>
          <div className={styles.filters}>
            <SegmentedControl
              label={t('common.kind')}
              value={search.kind ?? ALL_KINDS}
              options={KINDS}
              onValueChange={kind => setFilter({ kind: kind === ALL_KINDS ? undefined : kind })}
            />
          </div>
          <div className={styles.body}>
            <section aria-label={t('common.assets')} className={styles.list}>
              {assets.error && <p role="alert">{errorMessage(assets.error)}</p>}
              {assets.data && items.length === 0 && (
                <p className={styles.empty}>
                  {filtered
                    ? t('assets.noAssetsMatchTheseFilters')
                    : canEdit
                      ? t('assets.noAssetsYetUploadImages')
                      : t('assets.noAssetsYet')}
                </p>
              )}
              {selecting && deleting && items.length > 0 && (
                <div className={styles.bulk}>
                  {deleting && (
                    <Button
                      size="sm"
                      tone="danger"
                      disabled={checkedHere.length === 0}
                      onClick={() => setConfirmingBulk(true)}
                    >
                      {checkedHere.length === 0
                        ? t('assets.deleteSelected')
                        : t('assets.deleteSelected2', { count: checkedHere.length })}
                    </Button>
                  )}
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
                        aria-label={t('assets.select', { asset: asset.name })}
                        checked={checked.includes(asset.id)}
                        onCheckedChange={() => toggleChecked(asset.id)}
                      />
                    )}
                  </div>
                ))}
              </div>
              {total > ASSET_PAGE_SIZE && (
                <div className={styles.pager}>
                  <span className={styles.muted}>{t('common.of', { first, last, total })}</span>
                  <Button
                    variant="ghost"
                    tone="neutral"
                    size="sm"
                    disabled={page <= 1}
                    onClick={() => goTo(page - 1)}
                  >
                    {t('common.previous')}
                  </Button>
                  <Button
                    variant="ghost"
                    tone="neutral"
                    size="sm"
                    disabled={last >= total}
                    onClick={() => goTo(page + 1)}
                  >
                    {t('common.next')}
                  </Button>
                </div>
              )}
            </section>
            {selected && <Details key={selected.id} asset={selected} canEdit={canEdit} />}
          </div>
        </div>
      </div>
      <ConfirmDialog
        open={confirmingBulk}
        title={t('assets.deleteUnused', { count: checkedHere.length })}
        description={t('assets.theAssetsAreDeletedAnd')}
        error={deleteUnused.error ? errorMessage(deleteUnused.error) : undefined}
        pending={deleteUnused.isPending}
        confirmLabel={t('common.delete')}
        onConfirm={() =>
          deleteUnused.mutate(
            checkedHere.map(asset => asset.id),
            {
              onSuccess: result => {
                setConfirmingBulk(false);
                setChecked([]);
                toasts.add({
                  title: t('assets.deletedAssets', { count: result.deleted.length }),
                  ...(result.skipped.length > 0
                    ? {
                        description: t('assets.keptLinkedOrGone', { count: result.skipped.length })
                      }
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
