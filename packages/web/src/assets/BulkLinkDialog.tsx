import { narrowRoles } from '@hyllahq/api-types/allowedAssetRoles';
import { MAX_BULK_LINKS, MAX_MATCHED_FILES } from '@hyllahq/api-types/assetLinksContract';
import type { Asset } from '@hyllahq/api-types/assetsContract';
import { Button } from '@hyllahq/components/Button';
import { Checkbox } from '@hyllahq/components/Checkbox';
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
import { Input } from '@hyllahq/components/Input';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import dialogStyles from '../attributes/AttributeDialog.module.css';
import { errorMessage } from '../attributes/attributeQueries';
import { entityTypesQuery } from '../entities/entityTypeQueries';
import { IdentifierSystemSelect } from '../entities/IdentifierSystemSelect';
import { t } from '../i18n/i18n';
import { api } from '../lib/apiClient';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { uploadOrReuseAsset } from './assetFiles';
import { type BulkProblem, type BulkRow, bulkProblems, linkOrder, takesRole } from './bulkLink';
import { kindOfFile } from './entityAssetGroups';
import { assetRolesQuery } from './entityAssetQueries';
import styles from './BulkLinkDialog.module.css';

const CONCURRENT_UPLOADS = 3;

type Row = BulkRow & {
  id: string;
  file: File;
  /** Kept once uploaded, so that trying again only links. */
  asset?: Asset & { reused?: boolean };
  state: 'idle' | 'working' | 'linked' | 'already_linked' | 'failed';
  error?: string;
};

const problemText = (problem: BulkProblem) => {
  switch (problem) {
    case 'unknown_record':
      return t('assets.bulkUnknownRecord');
    case 'ambiguous':
      return t('assets.bulkAmbiguous');
    case 'forbidden':
      return t('assets.bulkForbidden');
    case 'unsupported_type':
      return t('assets.notATypeAssetsCan');
    case 'choose_role':
      return t('assets.bulkChooseRole');
    case 'role_not_allowed':
      return t('assets.roleNotAccepted');
    case 'role_kind_mismatch':
      return t('assets.bulkRoleKind');
    case 'already_linked':
      return t('assets.bulkAlreadyLinked');
    case 'single_role_taken':
      return t('assets.bulkSingleRole');
  }
};

const rowStatus = (row: Row, problem: BulkProblem | null) => {
  if (row.state === 'working') return t('assets.working');
  if (row.state === 'failed') return row.error ?? '';
  if (row.state === 'already_linked') return t('assets.bulkAlreadyLinked');
  if (row.state === 'linked') {
    return row.asset?.reused ? t('assets.bulkLinkedExisting') : t('assets.linked');
  }
  return problem === null ? t('assets.bulkReady') : problemText(problem);
};

/**
 * Links many files to records by their names: choose the files, preview what each name matches,
 * then upload and link those selected. A file the library has already is linked as it is.
 */
export const BulkLinkDialog = ({ onClose }: { onClose: () => void }) => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  const roles = useQuery(assetRolesQuery(workspace)).data ?? [];
  const entityTypes = useQuery(entityTypesQuery(workspace)).data;
  /** The roles that the record of a row accepts. */
  const acceptedBy = ({ match }: BulkRow) =>
    narrowRoles(
      roles,
      entityTypes?.find(type => type.id === match.entity_type_id)?.asset_roles ?? null
    );
  const [files, setFiles] = useState<File[]>([]);
  const [system, setSystem] = useState('');
  const [separator, setSeparator] = useState('_');
  const [defaultRole, setDefaultRole] = useState('');
  const [rows, setRows] = useState<Row[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const change = (index: number, changes: Partial<Row>) =>
    setRows(all => all!.map((row, at) => (at === index ? { ...row, ...changes } : row)));

  const preview = async () => {
    const matches = await api.assetBulkLinks.preview({
      workspace,
      system,
      separator,
      default_role: defaultRole === '' ? null : defaultRole,
      names: files.map(file => file.name)
    });
    setRows(
      matches.map((match, index): Row => {
        const file = files[index]!;
        return {
          id: `${index}-${file.name}`,
          file,
          match,
          kind: kindOfFile(file),
          role: match.role,
          selected: match.entity_id !== null && match.status !== 'already_linked',
          state: 'idle'
        };
      })
    );
  };

  const problems = rows === null ? [] : bulkProblems(rows, roles, acceptedBy);
  const isDone = (row: Row) => row.state === 'linked' || row.state === 'already_linked';
  const ready = (rows ?? []).flatMap((row, index) =>
    row.selected && !isDone(row) && problems[index] === null ? [index] : []
  );

  /** Uploads the files, then links them in the order their names give. */
  const link = async () => {
    const all = rows!;
    const assets = new Map<number, Asset>();
    const queue = ready.values();
    await Promise.all(
      Array.from({ length: CONCURRENT_UPLOADS }, async () => {
        for (const index of queue) {
          const row = all[index]!;
          change(index, { state: 'working', error: undefined });
          try {
            const asset = row.asset ?? (await uploadOrReuseAsset(workspace, row.file));
            assets.set(index, asset);
            change(index, { asset });
          } catch (failure) {
            change(index, { state: 'failed', error: errorMessage(failure) });
          }
        }
      })
    );
    const order = linkOrder(all).filter(index => assets.has(index));
    for (let start = 0; start < order.length; start += MAX_BULK_LINKS) {
      const batch = order.slice(start, start + MAX_BULK_LINKS);
      try {
        const results = await api.assetBulkLinks.link({
          workspace,
          items: batch.map(index => ({
            asset_id: assets.get(index)!.id,
            entity_id: all[index]!.match.entity_id!,
            role: all[index]!.role!
          }))
        });
        for (const [at, index] of batch.entries()) {
          const result = results[at]!;
          change(
            index,
            result.status === 'error'
              ? { state: 'failed', error: result.message ?? '' }
              : { state: result.status }
          );
        }
      } catch (failure) {
        for (const index of batch) {
          change(index, { state: 'failed', error: errorMessage(failure) });
        }
      }
    }
    await Promise.all(
      ['assets', 'entityAssets'].map(key =>
        queryClient.invalidateQueries({ queryKey: [key, workspace] })
      )
    );
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await (rows === null ? preview() : link());
    } catch (failure) {
      setError(errorMessage(failure));
    }
    setBusy(false);
  };

  const canPreview = files.length > 0 && files.length <= MAX_MATCHED_FILES && system !== '';

  return (
    <Dialog open onOpenChange={open => !open && !busy && onClose()}>
      <DialogContent className={styles.dialog}>
        <DialogHeader>
          <DialogTitle>{t('assets.bulkTitle')}</DialogTitle>
          <DialogDescription>{t('assets.bulkDescription')}</DialogDescription>
        </DialogHeader>
        <DialogForm onSubmit={submit}>
          <DialogBody>
            {rows === null ? (
              <div className={styles.fields}>
                <label className={styles.field}>
                  {t('assets.bulkFiles')}
                  <input
                    type="file"
                    multiple
                    accept=".jpg,.jpeg,.png,.webp,.tif,.tiff,.mp4,.pdf"
                    onChange={event => setFiles([...(event.target.files ?? [])])}
                  />
                </label>
                {files.length > MAX_MATCHED_FILES && (
                  <p className={dialogStyles.error} role="alert">
                    {t('assets.bulkTooMany', { max: MAX_MATCHED_FILES })}
                  </p>
                )}
                <label className={styles.field} htmlFor="bulk-system">
                  {t('assets.bulkSystem')}
                  <IdentifierSystemSelect
                    id="bulk-system"
                    className={styles.select}
                    value={system}
                    onChange={setSystem}
                  />
                </label>
                <label className={styles.field} htmlFor="bulk-separator">
                  {t('assets.bulkSeparator')}
                  <Input
                    id="bulk-separator"
                    value={separator}
                    maxLength={3}
                    onChange={event => setSeparator(event.target.value)}
                  />
                </label>
                <label className={styles.field}>
                  {t('assets.bulkDefaultRole')}
                  <select
                    className={styles.select}
                    value={defaultRole}
                    onChange={event => setDefaultRole(event.target.value)}
                  >
                    <option value="">{t('assets.bulkNoDefaultRole')}</option>
                    {roles.map(role => (
                      <option key={role.code} value={role.code}>
                        {role.label}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            ) : (
              <div className={styles.scroll}>
                <table className={styles.table}>
                  <thead>
                    <tr>
                      <th />
                      <th>{t('assets.fileName')}</th>
                      <th>{t('assets.bulkRecord')}</th>
                      <th>{t('common.role')}</th>
                      <th>{t('assets.bulkStatus')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((row, index) => {
                      const locked = busy || isDone(row);
                      const problem = problems[index] ?? null;
                      return (
                        <tr key={row.id} data-state={row.state}>
                          <td>
                            <Checkbox
                              aria-label={t('assets.bulkSelect', { file: row.file.name })}
                              checked={row.selected}
                              disabled={locked || row.match.entity_id === null}
                              onCheckedChange={selected =>
                                change(index, { selected: selected === true })
                              }
                            />
                          </td>
                          <td>{row.file.name}</td>
                          <td>{row.match.title ?? row.match.identifier}</td>
                          <td>
                            {takesRole(row) && (
                              <select
                                className={styles.select}
                                aria-label={t('assets.roleOf', { row: row.file.name })}
                                value={row.role ?? ''}
                                disabled={locked}
                                onChange={event =>
                                  change(index, {
                                    role: event.target.value || null,
                                    selected: true,
                                    state: 'idle'
                                  })
                                }
                              >
                                <option value="">{t('transfers.choose')}</option>
                                {acceptedBy(row)
                                  .filter(role => row.kind && role.kinds.includes(row.kind))
                                  .map(role => (
                                    <option key={role.code} value={role.code}>
                                      {role.label}
                                    </option>
                                  ))}
                              </select>
                            )}
                          </td>
                          <td role={row.state === 'failed' ? 'alert' : undefined}>
                            {rowStatus(row, problem)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
            {error && (
              <p className={dialogStyles.error} role="alert">
                {error}
              </p>
            )}
          </DialogBody>
          <DialogActions>
            {rows !== null && !rows.some(isDone) && (
              <Button
                type="button"
                variant="ghost"
                tone="neutral"
                disabled={busy}
                onClick={() => setRows(null)}
              >
                {t('assets.bulkBack')}
              </Button>
            )}
            <Button type="button" variant="ghost" tone="neutral" disabled={busy} onClick={onClose}>
              {rows?.some(isDone) ? t('common.close') : t('common.cancel')}
            </Button>
            <Button
              type="submit"
              disabled={busy || (rows === null ? !canPreview : ready.length === 0)}
            >
              {rows === null
                ? t('assets.bulkPreview')
                : t('assets.bulkLink', { count: ready.length })}
            </Button>
          </DialogActions>
        </DialogForm>
      </DialogContent>
    </Dialog>
  );
};
