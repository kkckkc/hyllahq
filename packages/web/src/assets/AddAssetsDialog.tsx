import { t } from '../i18n/i18n';
import type { Asset, AssetKind } from '@hyllahq/api-types/assetsContract';
import type { AssetRole } from '@hyllahq/api-types/assetLinksContract';
import {
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogForm,
  DialogHeader,
  DialogTitle
} from '@hyllahq/components/Dialog';
import { DialogCancel, DialogConfirm } from '@hyllahq/components/DialogButtons';
import { Input } from '@hyllahq/components/Input';
import { Select, SelectContent, SelectItem, SelectTrigger } from '@hyllahq/components/Select';
import { useToast } from '@hyllahq/components/Toast';
import { useQuery } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import dialogStyles from '../attributes/AttributeDialog.module.css';
import { errorMessage } from '../attributes/attributeQueries';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { assetFacts, duplicateWarning, formatSize } from './assetFormat';
import { Preview } from './AssetLibraryPage';
import { assetsQuery, useUploadAsset } from './assetQueries';
import { type DamChoice, DamPicker, damChoiceKey, kindOfDamAsset, reusedNotice } from './DamPicker';
import { useLinkDamAsset } from './damQueries';
import { defaultRole, kindOfFile, rolesFor } from './entityAssetGroups';
import { useLinkAsset } from './entityAssetQueries';
import styles from './EntityAssetsPanel.module.css';

export type AddMode = 'upload' | 'library' | 'dam';

type Row = {
  key: string;
  name: string;
  /** Null for a file of a type that assets cannot have. */
  kind: AssetKind | null;
  file?: File;
  dam?: DamChoice;
  asset?: Asset;
  role: string | null;
  /** The record the asset is linked on. */
  levelId: string;
  status: 'idle' | 'working' | 'done' | 'failed';
  error?: string;
};

const rowOfFile = (
  file: File,
  index: number,
  roles: readonly AssetRole[],
  levelId: string
): Row => {
  const kind = kindOfFile(file);
  return {
    key: `file-${index}-${file.name}`,
    name: file.name,
    kind,
    file,
    role: defaultRole(roles, kind),
    levelId,
    status: kind === null ? 'failed' : 'idle',
    ...(kind === null ? { error: t('assets.notATypeAssetsCan') } : {})
  };
};

const rowOfAsset = (asset: Asset, roles: readonly AssetRole[], levelId: string): Row => ({
  key: `asset-${asset.id}`,
  name: asset.name,
  kind: asset.kind,
  asset,
  role: defaultRole(roles, asset.kind),
  levelId,
  status: 'idle'
});

const rowOfDamAsset = (dam: DamChoice, roles: readonly AssetRole[], levelId: string): Row => ({
  key: `dam-${damChoiceKey(dam)}`,
  name: dam.name,
  kind: kindOfDamAsset(dam),
  dam,
  role: defaultRole(roles, kindOfDamAsset(dam)),
  levelId,
  status: 'idle'
});

/** Picks assets from the library, by name. */
const LibraryPicker = ({
  picked,
  onToggle
}: {
  picked: ReadonlySet<string>;
  onToggle: (asset: Asset) => void;
}) => {
  const workspace = useWorkspaceId();
  const [search, setSearch] = useState('');
  const list = useQuery(assetsQuery(workspace, { q: search.trim() || undefined }));
  return (
    <div className={styles.libraryPicker}>
      <label className={styles.blockLabel} htmlFor="library-search">
        {t('assets.library')}
      </label>
      <Input
        id="library-search"
        type="search"
        placeholder={t('assets.searchByFileName')}
        value={search}
        onChange={event => setSearch(event.target.value)}
      />
      {list.error ? (
        <p className={dialogStyles.error} role="alert">
          {errorMessage(list.error)}
        </p>
      ) : (list.data?.items.length ?? 0) === 0 && !list.isPending ? (
        <p className={styles.empty}>{t('assets.noAssetsMatch')}</p>
      ) : (
        <ul className={styles.picker}>
          {list.data?.items.map(asset => (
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
    </div>
  );
};

/**
 * Links assets on the record or on a level above it, each in a role of its own. Files are uploaded
 * first, then linked; one that fails stays in the list with its error, and the rest go through.
 */
export const AddAssetsDialog = ({
  mode,
  files,
  levels,
  roles,
  onClose
}: {
  mode: AddMode;
  files: readonly File[];
  /** The records a link can be made on, root first; the last is the one being edited. */
  levels: { id: string; label: string }[];
  roles: readonly AssetRole[];
  onClose: () => void;
}) => {
  const workspace = useWorkspaceId();
  const upload = useUploadAsset(workspace);
  const toasts = useToast();
  const link = useLinkAsset(workspace);
  const linkDam = useLinkDamAsset(workspace);
  const current = levels[levels.length - 1]!.id;
  const [rows, setRows] = useState<Row[]>(() =>
    files.map((file, index) => rowOfFile(file, index, roles, current))
  );
  const [busy, setBusy] = useState(false);

  const change = (key: string, changes: Partial<Row>) =>
    setRows(all => all.map(row => (row.key === key ? { ...row, ...changes } : row)));

  const toggle = (asset: Asset) =>
    setRows(all =>
      all.some(row => row.asset?.id === asset.id)
        ? all.filter(row => row.asset?.id !== asset.id)
        : [...all, rowOfAsset(asset, roles, current)]
    );

  const toggleDam = (choice: DamChoice) => {
    const added = rowOfDamAsset(choice, roles, current);
    setRows(all =>
      all.some(row => row.key === added.key)
        ? all.filter(row => row.key !== added.key)
        : [...all, added]
    );
  };

  const ready = rows.filter(row => row.status !== 'done' && row.kind !== null);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setBusy(true);
    let failures = 0;
    for (const row of ready) {
      if (row.role === null) {
        failures += 1;
        change(row.key, {
          status: 'failed',
          error: t('assets.noRoleTakesThisKind')
        });
        continue;
      }
      change(row.key, { status: 'working', error: undefined });
      try {
        // A file is uploaded once, even when linking it fails and is tried again
        let asset = row.asset;
        if (!asset && row.dam) {
          const linked = await linkDam.mutateAsync({
            connector: row.dam.connector,
            externalId: row.dam.external_id
          });
          const notice = reusedNotice(row.dam, linked);
          if (notice) toasts.add(notice);
          asset = linked;
        }
        asset ??= await upload.mutateAsync(row.file!);
        change(row.key, { asset });
        const warning = row.asset ? null : duplicateWarning(asset);
        if (warning) toasts.add(warning);
        await link.mutateAsync({
          entityId: row.levelId,
          assetId: asset.id,
          role: row.role
        });
        change(row.key, { status: 'done' });
      } catch (error) {
        failures += 1;
        change(row.key, { status: 'failed', error: errorMessage(error) });
      }
    }
    setBusy(false);
    // What went wrong stays on screen; otherwise there is nothing left to do here
    if (failures === 0 && rows.every(row => row.kind !== null)) onClose();
  };

  const levelItems = levels.map(level => ({
    value: level.id,
    label: level.label
  }));

  return (
    <Dialog open onOpenChange={open => !open && !busy && onClose()}>
      <DialogContent size="lg">
        <DialogHeader>
          <DialogTitle>
            {mode === 'upload'
              ? t('assets.uploadAssets')
              : mode === 'dam'
                ? t('assets.linkFromDam')
                : t('assets.linkAssetsFromTheLibrary')}
          </DialogTitle>
          <DialogDescription>
            {mode === 'upload'
              ? t('assets.theFilesGoToThe')
              : mode === 'dam'
                ? t('assets.theFilesStayInTheDam')
                : t('assets.chooseAssetsThenTheRole')}
          </DialogDescription>
        </DialogHeader>
        <DialogForm onSubmit={submit}>
          <DialogBody>
            {mode === 'library' && (
              <LibraryPicker
                picked={new Set(rows.flatMap(row => (row.asset ? [row.asset.id] : [])))}
                onToggle={toggle}
              />
            )}
            {mode === 'dam' && (
              <DamPicker
                picked={new Set(rows.flatMap(row => (row.dam ? [damChoiceKey(row.dam)] : [])))}
                onToggle={toggleDam}
              />
            )}
            {rows.length > 0 && (
              <div className={styles.rowsBlock}>
                <div className={styles.rowsHead} aria-hidden="true">
                  <span />
                  <span>{t('common.role')}</span>
                  <span>{t('assets.levelHeading')}</span>
                </div>
                <ul className={styles.rows}>
                  {rows.map(row => {
                    const choices = rolesFor(roles, row.kind).map(role => ({
                      value: role.code,
                      label: role.label
                    }));
                    const locked = row.status === 'done' || row.status === 'working' || busy;
                    return (
                      <li key={row.key} className={styles.row} data-status={row.status}>
                        <span className={styles.rowName}>
                          <span className={styles.name} title={row.name}>
                            {row.name}
                          </span>
                          <span className={styles.rowStatus} role={row.error ? 'alert' : undefined}>
                            {row.status === 'done'
                              ? t('assets.linked')
                              : row.status === 'working'
                                ? t('assets.working')
                                : (row.error ??
                                  (row.asset
                                    ? assetFacts(row.asset)
                                    : row.file
                                      ? formatSize(row.file.size)
                                      : row.dam
                                        ? formatSize(row.dam.size)
                                        : ''))}
                          </span>
                        </span>
                        <Select
                          items={choices}
                          value={row.role}
                          disabled={locked || row.kind === null}
                          onValueChange={value => change(row.key, { role: String(value) })}
                        >
                          <SelectTrigger
                            className={styles.rowSelect}
                            size="sm"
                            placeholder={t('common.role')}
                            aria-label={t('assets.roleOf', { row: row.name })}
                          />
                          <SelectContent>
                            {choices.map(choice => (
                              <SelectItem key={choice.value} value={choice.value}>
                                {choice.label}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                        <Select
                          items={levelItems}
                          value={row.levelId}
                          disabled={locked || row.kind === null || levels.length < 2}
                          onValueChange={value => change(row.key, { levelId: String(value) })}
                        >
                          <SelectTrigger
                            className={styles.rowSelect}
                            size="sm"
                            aria-label={t('assets.levelOf', { row: row.name })}
                          />
                          <SelectContent>
                            {levelItems.map(level => (
                              <SelectItem key={level.value} value={level.value}>
                                {level.label}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}
          </DialogBody>
          <DialogActions>
            <DialogCancel disabled={busy} onClick={onClose}>
              {rows.some(row => row.status === 'done') ? t('common.close') : t('common.cancel')}
            </DialogCancel>
            <DialogConfirm type="submit" disabled={busy || ready.length === 0}>
              {busy ? t('common.adding') : t('assets.addAssets', { count: ready.length })}
            </DialogConfirm>
          </DialogActions>
        </DialogForm>
      </DialogContent>
    </Dialog>
  );
};
