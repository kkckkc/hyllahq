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
import { DialogCancel, DialogConfirm, DialogSecondary } from '@hyllahq/components/DialogButtons';
import { Field, FieldLabel } from '@hyllahq/components/Field';
import { Input } from '@hyllahq/components/Input';
import { Select, SelectContent, SelectItem, SelectTrigger } from '@hyllahq/components/Select';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@hyllahq/components/Table';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import dialogStyles from '../attributes/AttributeDialog.module.css';
import { errorMessage } from '../attributes/attributeQueries';
import { entityTypesQuery } from '../entities/entityTypeQueries';
import { identifierTypesOf } from '../entities/IdentifierSystemSelect';
import { t } from '../i18n/i18n';
import { api } from '../lib/apiClient';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { uploadOrReuseAsset } from './assetFiles';
import { type BulkProblem, type BulkRow, bulkProblems, linkOrder, takesRole } from './bulkLink';
import { kindOfFile } from './entityAssetGroups';
import { assetRolesQuery } from './entityAssetQueries';
import { useFilePicker } from './useFilePicker';
import styles from './BulkLinkDialog.module.css';

/** Stands for no default role, which a select cannot hold as an empty value. */
const NO_ROLE = 'none';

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
  const picker = useFilePicker(true, setFiles);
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

  const systemChoices = identifierTypesOf(entityTypes ?? []).map(({ code, label }) => ({
    value: code,
    label: `${label} (${code})`
  }));
  const defaultRoleChoices = [
    { value: NO_ROLE, label: t('assets.bulkNoDefaultRole') },
    ...roles.map(role => ({ value: role.code, label: role.label }))
  ];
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
                <Field>
                  <FieldLabel>{t('assets.bulkFiles')}</FieldLabel>
                  <div className={styles.files}>
                    <Button variant="outline" tone="neutral" onClick={picker.open}>
                      {t('assets.bulkChooseFiles')}
                    </Button>
                    <span className={styles.chosen}>
                      {files.length === 0
                        ? t('assets.bulkNoFilesChosen')
                        : t('assets.bulkFilesChosen', { count: files.length })}
                    </span>
                    {picker.element}
                  </div>
                  {files.length > MAX_MATCHED_FILES && (
                    <p className={dialogStyles.error} role="alert">
                      {t('assets.bulkTooMany', { max: MAX_MATCHED_FILES })}
                    </p>
                  )}
                </Field>
                <Field>
                  <FieldLabel>{t('assets.bulkSystem')}</FieldLabel>
                  <Select
                    items={systemChoices}
                    value={system === '' ? null : system}
                    onValueChange={value => setSystem(value === null ? '' : String(value))}
                  >
                    <SelectTrigger placeholder={t('transfers.choose')} />
                    <SelectContent>
                      {systemChoices.map(choice => (
                        <SelectItem key={choice.value} value={choice.value}>
                          {choice.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Field>
                <Field>
                  <FieldLabel>{t('assets.bulkSeparator')}</FieldLabel>
                  <Input
                    value={separator}
                    maxLength={3}
                    onChange={event => setSeparator(event.target.value)}
                  />
                </Field>
                <Field>
                  <FieldLabel>{t('assets.bulkDefaultRole')}</FieldLabel>
                  <Select
                    items={defaultRoleChoices}
                    value={defaultRole === '' ? NO_ROLE : defaultRole}
                    onValueChange={value =>
                      setDefaultRole(value === NO_ROLE || value === null ? '' : String(value))
                    }
                  >
                    <SelectTrigger />
                    <SelectContent>
                      {defaultRoleChoices.map(choice => (
                        <SelectItem key={choice.value} value={choice.value}>
                          {choice.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Field>
              </div>
            ) : (
              <div className={styles.scroll}>
                <Table size="sm">
                  <TableHeader>
                    <TableRow>
                      <TableHead />
                      <TableHead>{t('assets.fileName')}</TableHead>
                      <TableHead>{t('assets.bulkRecord')}</TableHead>
                      <TableHead>{t('common.role')}</TableHead>
                      <TableHead>{t('assets.bulkStatus')}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {rows.map((row, index) => {
                      const locked = busy || isDone(row);
                      const problem = problems[index] ?? null;
                      const choices = acceptedBy(row)
                        .filter(role => row.kind && role.kinds.includes(row.kind))
                        .map(role => ({ value: role.code, label: role.label }));
                      return (
                        <TableRow key={row.id} data-state={row.state}>
                          <TableCell>
                            <Checkbox
                              aria-label={t('assets.bulkSelect', { file: row.file.name })}
                              checked={row.selected}
                              disabled={locked || row.match.entity_id === null}
                              onCheckedChange={selected =>
                                change(index, { selected: selected === true })
                              }
                            />
                          </TableCell>
                          <TableCell className={styles.name}>{row.file.name}</TableCell>
                          <TableCell>{row.match.title ?? row.match.identifier}</TableCell>
                          <TableCell>
                            {takesRole(row) && (
                              <Select
                                items={choices}
                                value={row.role}
                                disabled={locked}
                                onValueChange={value =>
                                  change(index, {
                                    role: value === null ? null : String(value),
                                    selected: true,
                                    state: 'idle'
                                  })
                                }
                              >
                                <SelectTrigger
                                  size="sm"
                                  placeholder={t('transfers.choose')}
                                  aria-label={t('assets.roleOf', { row: row.file.name })}
                                />
                                <SelectContent>
                                  {choices.map(choice => (
                                    <SelectItem key={choice.value} value={choice.value}>
                                      {choice.label}
                                    </SelectItem>
                                  ))}
                                </SelectContent>
                              </Select>
                            )}
                          </TableCell>
                          <TableCell
                            className={styles.status}
                            data-state={row.state}
                            role={row.state === 'failed' ? 'alert' : undefined}
                          >
                            {rowStatus(row, problem)}
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </div>
            )}
            {error && (
              <p className={dialogStyles.error} role="alert">
                {error}
              </p>
            )}
          </DialogBody>
          <DialogActions>
            <DialogCancel disabled={busy} onClick={onClose}>
              {rows?.some(isDone) ? t('common.close') : t('common.cancel')}
            </DialogCancel>
            {rows !== null && !rows.some(isDone) && (
              <DialogSecondary disabled={busy} onClick={() => setRows(null)}>
                {t('assets.bulkBack')}
              </DialogSecondary>
            )}
            <DialogConfirm
              type="submit"
              disabled={busy || (rows === null ? !canPreview : ready.length === 0)}
            >
              {rows === null
                ? t('assets.bulkPreview')
                : t('assets.bulkLink', { count: ready.length })}
            </DialogConfirm>
          </DialogActions>
        </DialogForm>
      </DialogContent>
    </Dialog>
  );
};
