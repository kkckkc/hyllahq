import type { RollbackSelection } from '@hyllahq/api-types/releasesContract';
import type {
  ReleaseRollback,
  WorkspaceRelease
} from '@hyllahq/api-types/workspaceReleasesContract';
import { Button } from '@hyllahq/components/Button';
import { Checkbox } from '@hyllahq/components/Checkbox';
import {
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogHeader,
  DialogTitle
} from '@hyllahq/components/Dialog';
import { DialogCancel } from '@hyllahq/components/DialogButtons';
import { Field, FieldLabel } from '@hyllahq/components/Field';
import { ORPCError } from '@orpc/client';
import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { PAGE, Pagination } from '../channels/Pagination';
import { t } from '../i18n/i18n';
import { api } from '../lib/apiClient';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { RollbackReport } from './RollbackReport';
import styles from './Releases.module.css';
import { usePlaceLabel, useRefreshReleases } from './releaseQueries';
import { releaseTitle } from './releaseText';

/** The channels a release went to, with the targets of each below. */
const TargetChoices = ({
  channels,
  selected,
  disabled,
  onChange
}: {
  channels: ReleaseRollback['channels'];
  selected: readonly string[];
  disabled: boolean;
  onChange: (targets: string[]) => void;
}) => {
  const placeLabel = usePlaceLabel();
  const choose = (ids: readonly string[], checked: boolean) => {
    const others = selected.filter(id => !ids.includes(id));
    onChange(checked ? [...others, ...ids] : others);
  };
  return (
    <fieldset className={styles.choices} disabled={disabled}>
      <legend>{t('common.channels')}</legend>
      {channels.map(channel => {
        const label = placeLabel(channel);
        const ids = channel.targets.map(target => target.id);
        const chosen = ids.filter(id => selected.includes(id)).length;
        return (
          <div key={label}>
            <Checkbox
              checked={chosen === ids.length}
              indeterminate={chosen > 0 && chosen < ids.length}
              disabled={disabled}
              onCheckedChange={checked => choose(ids, checked)}
            >
              {label}
            </Checkbox>
            <fieldset className={styles.nested} aria-label={label}>
              {channel.targets.map(target => (
                <Checkbox
                  key={target.id}
                  checked={selected.includes(target.id)}
                  disabled={disabled}
                  onCheckedChange={checked => choose([target.id], checked)}
                >
                  {target.name}
                </Checkbox>
              ))}
            </fieldset>
          </div>
        );
      })}
    </fieldset>
  );
};

const RollbackForm = ({
  release,
  onCreated,
  onClose
}: {
  release: WorkspaceRelease;
  onCreated: (rollback: WorkspaceRelease) => void;
  onClose: () => void;
}) => {
  const workspace = useWorkspaceId();
  const refresh = useRefreshReleases();
  /** Null for all of them, as with the targets */
  const [products, setProducts] = useState<string[] | null>(null);
  const [targets, setTargets] = useState<string[] | null>(null);
  const [scopeOffset, setScopeOffset] = useState(0);
  const [offset, setOffset] = useState(0);
  const [reason, setReason] = useState('');
  const [requestKey, setRequestKey] = useState(() => crypto.randomUUID());
  const reasonId = useId();
  const args = { workspace, id: release.id };
  const previewOf = (selection: RollbackSelection, at: number) => ({
    queryKey: ['rollback-preview', args, selection, at],
    queryFn: () =>
      api.workspaceReleases.rollback.preview({ ...args, selection, offset: at, limit: PAGE }),
    placeholderData: keepPreviousData
  });
  const selection: RollbackSelection = {
    target_ids: targets ?? undefined,
    product_ids: products ?? undefined
  };
  const whole = useQuery(previewOf({}, scopeOffset));
  const valid = targets?.length !== 0 && products?.length !== 0;
  const preview = useQuery({ ...previewOf(selection, offset), enabled: valid });
  const send = useMutation({
    mutationFn: (fingerprint: string) =>
      api.workspaceReleases.rollback.create({
        ...args,
        selection,
        fingerprint,
        reason,
        request_key: requestKey
      }),
    onSuccess: async rollback => {
      await refresh();
      onCreated(rollback);
    },
    onError: error => {
      if (error instanceof ORPCError && error.status === 409) void preview.refetch();
    }
  });
  const changed = () => {
    setRequestKey(crypto.randomUUID());
    send.reset();
  };
  const chooseProducts = (chosen: string[] | null) => {
    setProducts(chosen);
    setOffset(0);
    changed();
  };
  const channels = whole.data?.channels ?? [];
  const all = channels.flatMap(channel => channel.targets.map(target => target.id));
  const pageProducts = [
    ...new Set(whole.data?.rows.flatMap(row => (row.product_id === null ? [] : [row.product_id])))
  ];
  const report = valid ? preview.data : undefined;
  const failure = send.error ?? preview.error ?? whole.error;
  const ready =
    report !== undefined &&
    !preview.isFetching &&
    report.total > report.blockers &&
    reason.trim() !== '';
  return (
    <>
      <DialogBody className={styles.form}>
        {failure && <p role="alert">{errorMessage(failure)}</p>}
        <TargetChoices
          channels={channels}
          selected={targets ?? all}
          disabled={send.isPending}
          onChange={ids => {
            setTargets(ids.length === all.length ? null : ids);
            setOffset(0);
            changed();
          }}
        />
        <fieldset className={styles.choices} disabled={send.isPending}>
          <legend>{t('channels.rollbackProducts')}</legend>
          <Checkbox
            checked={products === null}
            onCheckedChange={checked => chooseProducts(checked ? null : [])}
          >
            {t('channels.rollbackAllProducts')}
          </Checkbox>
          {products !== null && (
            <div className={styles.nested}>
              {pageProducts.map(id => (
                <Checkbox
                  key={id}
                  checked={products.includes(id)}
                  onCheckedChange={checked =>
                    chooseProducts(checked ? [...products, id] : products.filter(one => one !== id))
                  }
                >
                  {whole.data?.titles[id] ?? id}
                </Checkbox>
              ))}
              <Pagination
                offset={scopeOffset}
                total={whole.data?.total ?? 0}
                onChange={setScopeOffset}
              />
            </div>
          )}
        </fieldset>
        {report && (
          <section aria-label={t('releases.preview')} aria-busy={preview.isFetching}>
            {report.blockers > 0 && <p>{t('releases.rollbackBlocked')}</p>}
            {report.total > report.blockers && (
              <p>
                {report.approval === null
                  ? t('releases.noSignOff')
                  : t('releases.signOff', { role: report.approval.label })}
              </p>
            )}
            <RollbackReport report={report} offset={offset} onOffsetChange={setOffset} />
          </section>
        )}
        <Field>
          <FieldLabel htmlFor={reasonId}>{t('channels.rollbackReason')}</FieldLabel>
          <textarea
            id={reasonId}
            required
            disabled={send.isPending}
            value={reason}
            maxLength={1000}
            onChange={event => {
              setReason(event.target.value);
              changed();
            }}
          />
        </Field>
      </DialogBody>
      <DialogActions>
        <DialogCancel onClick={onClose}>{t('common.cancel')}</DialogCancel>
        <Button
          disabled={!ready || send.isPending}
          onClick={() => {
            if (report) send.mutate(report.fingerprint);
          }}
        >
          {t('channels.rollbackSubmit')}
        </Button>
      </DialogActions>
    </>
  );
};

/** Undoes a release on all its channels, or on some of them, after a preview. */
export const RollbackDialog = ({
  release,
  onCreated,
  onClose
}: {
  release: WorkspaceRelease;
  onCreated: (rollback: WorkspaceRelease) => void;
  onClose: () => void;
}) => (
  <Dialog open onOpenChange={open => !open && onClose()}>
    <DialogContent size="lg">
      <DialogHeader>
        <DialogTitle>{t('releases.rollbackTitle', { release: releaseTitle(release) })}</DialogTitle>
      </DialogHeader>
      <RollbackForm release={release} onCreated={onCreated} onClose={onClose} />
    </DialogContent>
  </Dialog>
);
