import { t } from '../i18n/i18n';
import { ASSET_KINDS, type AssetKind } from '@hyllahq/api-types/assetsContract';
import type { AssetRole } from '@hyllahq/api-types/assetLinksContract';
import { Button } from '@hyllahq/components/Button';
import { MoreIcon, TrashIcon } from '@hyllahq/components/icons';
import { Menu, MenuContent, MenuItem, MenuTrigger } from '@hyllahq/components/Menu';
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
import { Field, FieldLabel } from '@hyllahq/components/Field';
import { Fieldset, FieldsetLegend } from '@hyllahq/components/Fieldset';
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
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import dialogStyles from '../attributes/AttributeDialog.module.css';
import { errorMessage } from '../attributes/attributeQueries';
import { useCan } from '../auth/workspaceAccess';
import { api } from '../lib/apiClient';
import { CodeField, useCodeDraft } from '../lib/CodeField';
import { PageHeader } from '../routes/PageHeader';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import styles from './AssetRolesPage.module.css';
import { assetRolesQuery } from './entityAssetQueries';
import { KIND_TITLES } from './entityAssetGroups';

const NO_DEMOTION = '';

/** Creates a role, or changes how an existing one reads and which assets it takes. */
const AssetRoleDialog = ({
  role,
  roles,
  onClose
}: {
  /** Null to create a new role. */
  role: AssetRole | null;
  roles: readonly AssetRole[];
  onClose: () => void;
}) => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  const [label, setLabel] = useState(role?.label ?? '');
  const [kinds, setKinds] = useState<AssetKind[]>(role?.kinds ?? ['image']);
  const [single, setSingle] = useState(role?.single ?? false);
  const [demoteTo, setDemoteTo] = useState(role?.demote_to ?? NO_DEMOTION);
  const [altRequired, setAltRequired] = useState(role?.alt_required ?? false);
  const [error, setError] = useState<unknown>(null);
  const { code, setCode, locked } = useCodeDraft(label, role?.code);

  // A role demotes to one with many links per level that takes every kind this one takes
  const targets = roles
    .filter(
      other =>
        other.code !== role?.code &&
        !other.single &&
        kinds.every(kind => other.kinds.includes(kind))
    )
    .map(other => ({ value: other.code, label: other.label }));
  const demotions = [{ value: NO_DEMOTION, label: t('assets.unlinkIt') }, ...targets];

  const save = useMutation({
    mutationFn: async () => {
      const demote_to = single && demoteTo !== NO_DEMOTION ? demoteTo : null;
      if (role) {
        await api.assetRoles.update({
          workspace,
          role: role.code,
          label,
          kinds,
          single,
          demote_to,
          alt_required: altRequired
        });
        return;
      }
      await api.assetRoles.create({
        workspace,
        code,
        label,
        kinds,
        single,
        demote_to,
        alt_required: altRequired
      });
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: ['assetRoles', workspace]
      });
      onClose();
    },
    onError: setError
  });

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    save.mutate();
  };

  return (
    <Dialog open onOpenChange={open => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{role ? role.label : t('assets.newAssetRole')}</DialogTitle>
          <DialogDescription>{t('assets.aRoleSaysWhatA')}</DialogDescription>
        </DialogHeader>
        <DialogForm onSubmit={submit}>
          <DialogBody>
            <Field>
              <FieldLabel>{t('common.name')}</FieldLabel>
              <Input required value={label} onChange={event => setLabel(event.target.value)} />
            </Field>
            <CodeField code={code} locked={locked} onChange={setCode} />
            <Fieldset>
              <FieldsetLegend>{t('assets.takes')}</FieldsetLegend>
              <div className={styles.checks}>
                {ASSET_KINDS.map(kind => (
                  <label key={kind} className={styles.inline}>
                    <input
                      type="checkbox"
                      checked={kinds.includes(kind)}
                      onChange={event =>
                        setKinds(
                          event.target.checked
                            ? [...kinds, kind]
                            : kinds.filter(other => other !== kind)
                        )
                      }
                    />
                    {KIND_TITLES[kind]}
                  </label>
                ))}
              </div>
            </Fieldset>
            <label className={styles.inline}>
              <input
                type="checkbox"
                checked={single}
                onChange={event => setSingle(event.target.checked)}
              />
              {t('assets.oneLinkPerLevelWhich')}
            </label>
            {kinds.includes('image') && (
              <label className={styles.inline}>
                <input
                  type="checkbox"
                  checked={altRequired}
                  onChange={event => setAltRequired(event.target.checked)}
                />
                {t('assets.requireAltTextInEvery')}
              </label>
            )}
            {single && (
              <Field>
                <FieldLabel>{t('assets.whenAnotherAssetTakesIts')}</FieldLabel>
                <Select
                  items={demotions}
                  value={demoteTo}
                  onValueChange={value => setDemoteTo(String(value))}
                >
                  <SelectTrigger aria-label={t('assets.whenAnotherAssetTakesIts')} />
                  <SelectContent>
                    {demotions.map(option => (
                      <SelectItem key={option.value} value={option.value}>
                        {option.value === NO_DEMOTION
                          ? option.label
                          : t('assets.moveItTo', { option: option.label })}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
            )}
            {error !== null && (
              <p className={dialogStyles.error} role="alert">
                {errorMessage(error)}
              </p>
            )}
          </DialogBody>
          <DialogActions>
            <DialogCancel onClick={onClose}>{t('common.cancel')}</DialogCancel>
            <DialogConfirm type="submit" disabled={save.isPending || kinds.length === 0}>
              {save.isPending ? t('common.saving') : t('common.save')}
            </DialogConfirm>
          </DialogActions>
        </DialogForm>
      </DialogContent>
    </Dialog>
  );
};

/** The roles assets can have when they are linked to records. */
export const AssetRolesPage = () => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  const roles = useQuery(assetRolesQuery(workspace));
  const canEdit = useCan('schema.edit');
  const [dialog, setDialog] = useState<{ role: AssetRole | null } | null>(null);

  const remove = useMutation({
    mutationFn: (code: string) => api.assetRoles.delete({ workspace, role: code }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['assetRoles', workspace] })
  });

  const failure = roles.error ?? remove.error;
  const list = roles.data ?? [];

  return (
    <div className={styles.page}>
      <PageHeader
        eyebrow={t('common.model')}
        title={t('common.assetRoles')}
        subtitle={roles.data ? t('assets.roles', { count: roles.data.length }) : undefined}
      >
        {canEdit && (
          <Button onClick={() => setDialog({ role: null })}>{t('assets.newAssetRole')}</Button>
        )}
      </PageHeader>
      {failure && <p role="alert">{errorMessage(failure)}</p>}
      {list.length > 0 && (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('common.role')}</TableHead>
              <TableHead>{t('assets.takes')}</TableHead>
              <TableHead>{t('assets.perLevel')}</TableHead>
              {canEdit && <TableHead />}
            </TableRow>
          </TableHeader>
          <TableBody>
            {list.map(role => (
              <TableRow key={role.code}>
                <TableCell>
                  <span className={styles.name}>
                    {role.label}
                    <code className={styles.code}>{role.code}</code>
                  </span>
                </TableCell>
                <TableCell>{role.kinds.map(kind => KIND_TITLES[kind]).join(', ')}</TableCell>
                <TableCell>
                  {role.single ? t('assets.oneInheritedWhenMissing') : t('assets.anyNumber')}
                  {role.alt_required && (
                    <>
                      <br />
                      <span className={styles.muted}>{t('assets.altTextRequired')}</span>
                    </>
                  )}
                  {role.demote_to && (
                    <>
                      <br />
                      <span className={styles.muted}>
                        {t('assets.aReplacedLinkMovesTo')}{' '}
                        {list.find(other => other.code === role.demote_to)?.label ?? role.demote_to}
                      </span>
                    </>
                  )}
                </TableCell>
                {canEdit && (
                  <TableCell>
                    <span className={styles.actions}>
                      <Menu>
                        <MenuTrigger
                          render={
                            <Button
                              variant="ghost"
                              tone="neutral"
                              size="sm"
                              aria-label={t('common.actionsFor', { label: role.label })}
                            />
                          }
                        >
                          <MoreIcon />
                        </MenuTrigger>
                        <MenuContent align="end">
                          <MenuItem onClick={() => setDialog({ role })}>
                            {t('common.edit')}
                          </MenuItem>
                          <MenuItem
                            tone="danger"
                            icon={<TrashIcon />}
                            onClick={() => remove.mutate(role.code)}
                          >
                            {t('common.delete')}
                          </MenuItem>
                        </MenuContent>
                      </Menu>
                    </span>
                  </TableCell>
                )}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      {dialog && (
        <AssetRoleDialog
          key={dialog.role?.code ?? 'new'}
          role={dialog.role}
          roles={list}
          onClose={() => setDialog(null)}
        />
      )}
    </div>
  );
};
