import {
  type ArchivedFilter,
  archivedFilters,
  type ArchivedItem,
  MAX_DELETE_AFTER_MONTHS
} from '@hyllahq/api-types/archiveContract';
import { Button } from '@hyllahq/components/Button';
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
import { Field, FieldLabel } from '@hyllahq/components/Field';
import { Input } from '@hyllahq/components/Input';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@hyllahq/components/Table';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import dialogStyles from '../attributes/AttributeDialog.module.css';
import { errorMessage } from '../attributes/attributeQueries';
import { useCan } from '../auth/workspaceAccess';
import { entityTypesQuery } from '../entities/entityTypeQueries';
import { format, t } from '../i18n/i18n';
import { api } from '../lib/apiClient';
import { PageHeader } from '../routes/PageHeader';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import styles from './ArchivedPage.module.css';

const PAGE_SIZE = 50;

const channelState = (item: ArchivedItem) => {
  if (!item.released) return t('archive.neverReleased');
  if (item.pending_targets.length > 0) {
    return t('archive.pendingIn', { targets: item.pending_targets.join(', ') });
  }
  return item.delisted_targets > 0
    ? t('archive.delisted', { count: item.delisted_targets })
    : t('archive.notDelivered');
};

/** Why a record cannot be deleted yet. */
const deleteHint = (item: ArchivedItem) => {
  if (item.can_delete) return undefined;
  if (item.pending_targets.length > 0 || item.deletable_from === null) {
    return t('archive.waitForDelisting');
  }
  return t('archive.deletableFrom', { date: format().date(item.deletable_from) });
};

const DeleteDialog = ({
  item,
  onClose,
  onDeleted
}: {
  item: ArchivedItem;
  onClose: () => void;
  onDeleted: () => Promise<void>;
}) => {
  const workspace = useWorkspaceId();
  const [typed, setTyped] = useState('');
  const remove = useMutation({
    mutationFn: () => api.entities.delete({ workspace, id: item.entity.id }),
    onSuccess: async () => {
      await onDeleted();
      onClose();
    }
  });

  return (
    <Dialog open onOpenChange={open => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('archive.deleteTitle', { title: item.title })}</DialogTitle>
          <DialogDescription>{t('archive.deleteDescription')}</DialogDescription>
        </DialogHeader>
        <DialogForm
          onSubmit={event => {
            event.preventDefault();
            remove.mutate();
          }}
        >
          <DialogBody>
            <Field>
              <FieldLabel>{t('archive.typeToConfirm', { text: item.title })}</FieldLabel>
              <Input value={typed} onChange={event => setTyped(event.target.value)} />
            </Field>
            {remove.error && (
              <p className={dialogStyles.error} role="alert">
                {errorMessage(remove.error)}
              </p>
            )}
          </DialogBody>
          <DialogActions>
            <Button type="button" variant="ghost" tone="neutral" onClick={onClose}>
              {t('common.cancel')}
            </Button>
            <Button
              type="submit"
              tone="danger"
              disabled={typed.trim() !== item.title.trim() || remove.isPending}
            >
              {t('archive.deletePermanently')}
            </Button>
          </DialogActions>
        </DialogForm>
      </DialogContent>
    </Dialog>
  );
};

const PolicyDialog = ({ months, onClose }: { months: number; onClose: () => void }) => {
  const workspace = useWorkspaceId();
  const client = useQueryClient();
  const [value, setValue] = useState(String(months));
  const save = useMutation({
    mutationFn: () => api.archive.setPolicy({ workspace, delete_after_months: Number(value) }),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ['archived', workspace] });
      onClose();
    }
  });

  return (
    <Dialog open onOpenChange={open => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('archive.policy')}</DialogTitle>
        </DialogHeader>
        <DialogForm
          onSubmit={event => {
            event.preventDefault();
            save.mutate();
          }}
        >
          <DialogBody>
            <Field>
              <FieldLabel>{t('archive.policyMonths')}</FieldLabel>
              <Input
                type="number"
                required
                step={1}
                min={0}
                max={MAX_DELETE_AFTER_MONTHS}
                value={value}
                onChange={event => setValue(event.target.value)}
              />
            </Field>
            {save.error && (
              <p className={dialogStyles.error} role="alert">
                {errorMessage(save.error)}
              </p>
            )}
          </DialogBody>
          <DialogActions>
            <Button type="button" variant="ghost" tone="neutral" onClick={onClose}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" disabled={save.isPending}>
              {t('common.save')}
            </Button>
          </DialogActions>
        </DialogForm>
      </DialogContent>
    </Dialog>
  );
};

/** The archived records of a type, with what channels still hold and what may be deleted. */
export const ArchivedPage = ({ entityTypeId }: { entityTypeId: string }) => {
  const workspace = useWorkspaceId();
  const client = useQueryClient();
  const canEdit = useCan('data.edit');
  const canManage = useCan('members.manage');
  const [filter, setFilter] = useState<ArchivedFilter>('all');
  const [page, setPage] = useState(0);
  const [deleting, setDeleting] = useState<ArchivedItem | null>(null);
  const [policy, setPolicy] = useState(false);
  const entityType = useQuery(entityTypesQuery(workspace)).data?.find(
    item => item.id === entityTypeId
  );
  const archived = useQuery({
    queryKey: ['archived', workspace, entityTypeId, filter, page],
    queryFn: () =>
      api.archive.list({
        workspace,
        entity_type_id: entityTypeId,
        filter,
        offset: page * PAGE_SIZE,
        limit: PAGE_SIZE
      })
  });

  const refresh = async () => {
    await client.invalidateQueries({ queryKey: ['archived', workspace] });
    await client.invalidateQueries({ queryKey: ['entities'] });
  };
  const restore = useMutation({
    mutationFn: (id: string) => api.entities.update({ workspace, id, status: 'draft' }),
    onSuccess: refresh
  });

  const data = archived.data;
  const failure = archived.error ?? restore.error;

  return (
    <div className={styles.page}>
      <PageHeader
        eyebrow={entityType?.label ?? t('common.catalog')}
        title={t('archive.pageTitle')}
        subtitle={t('archive.pageSubtitle')}
      >
        {canManage && data && (
          <Button variant="outline" tone="neutral" onClick={() => setPolicy(true)}>
            {t('archive.policy')}
          </Button>
        )}
        <Link to="/$workspace/catalog/$entityTypeId" params={{ workspace, entityTypeId }}>
          {t('archive.back')}
        </Link>
      </PageHeader>
      <fieldset className={styles.filters}>
        <legend>{t('archive.filter')}</legend>
        {archivedFilters.map(item => (
          <Button
            key={item}
            size="sm"
            variant={filter === item ? 'solid' : 'outline'}
            tone="neutral"
            aria-pressed={filter === item}
            onClick={() => {
              setFilter(item);
              setPage(0);
            }}
          >
            {t(`archive.filter_${item}`, { total: data?.counts[item] ?? 0 })}
          </Button>
        ))}
      </fieldset>
      {failure && <p role="alert">{errorMessage(failure)}</p>}
      {data && data.items.length === 0 && <p>{t('archive.empty')}</p>}
      {data && data.items.length > 0 && (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('archive.record')}</TableHead>
              <TableHead>{t('archive.archived')}</TableHead>
              <TableHead>{t('archive.reason')}</TableHead>
              <TableHead>{t('archive.channelState')}</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {data.items.map(item => (
              <TableRow key={item.entity.id}>
                <TableCell>
                  <Link
                    to="/$workspace/catalog/$entityTypeId/$entityId"
                    params={{ workspace, entityTypeId, entityId: item.entity.id }}
                  >
                    {item.title}
                  </Link>
                </TableCell>
                <TableCell>
                  {format().date(item.archived_at)}
                  {item.archived_by && ` ${t('archive.by', { name: item.archived_by })}`}
                </TableCell>
                <TableCell>
                  {item.reason && t(`archive.reason_${item.reason}`)}
                  {item.note && <div>{item.note}</div>}
                </TableCell>
                <TableCell>
                  {channelState(item)}
                  {!item.can_delete && <div className={styles.muted}>{deleteHint(item)}</div>}
                </TableCell>
                <TableCell>
                  {canEdit && (
                    <span className={styles.actions}>
                      <Button
                        size="sm"
                        variant="outline"
                        tone="neutral"
                        disabled={restore.isPending}
                        onClick={() => restore.mutate(item.entity.id)}
                      >
                        {t('archive.restore')}
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        tone="danger"
                        disabled={!item.can_delete}
                        onClick={() => setDeleting(item)}
                      >
                        {t('archive.delete')}
                      </Button>
                    </span>
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      {data && data.counts[filter] > PAGE_SIZE && (
        <div className={styles.actions}>
          <Button
            variant="outline"
            tone="neutral"
            disabled={page === 0}
            onClick={() => setPage(page - 1)}
          >
            {t('archive.previous')}
          </Button>
          <Button
            variant="outline"
            tone="neutral"
            disabled={(page + 1) * PAGE_SIZE >= data.counts[filter]}
            onClick={() => setPage(page + 1)}
          >
            {t('archive.next_page')}
          </Button>
        </div>
      )}
      {deleting && (
        <DeleteDialog item={deleting} onClose={() => setDeleting(null)} onDeleted={refresh} />
      )}
      {policy && data && (
        <PolicyDialog months={data.delete_after_months} onClose={() => setPolicy(false)} />
      )}
    </div>
  );
};
