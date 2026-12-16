import { ORPCError } from '@orpc/client';
import type {
  Release,
  RollbackPreview,
  RollbackSelection
} from '@hyllahq/api-types/releasesContract';
import { Button } from '@hyllahq/components/Button';
import { Field, FieldLabel } from '@hyllahq/components/Field';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@hyllahq/components/Table';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { format, t } from '../i18n/i18n';
import { api } from '../lib/apiClient';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import styles from './ChannelsPage.module.css';

const PAGE = 25;

const PageButtons = ({
  offset,
  total,
  setOffset
}: {
  offset: number;
  total: number;
  setOffset: (offset: number) => void;
}) => (
  <div className={styles.actions}>
    {offset > 0 && (
      <Button variant="ghost" onClick={() => setOffset(offset - PAGE)}>
        {t('channels.publicationPreviousPage')}
      </Button>
    )}
    {offset + PAGE < total && (
      <Button variant="ghost" onClick={() => setOffset(offset + PAGE)}>
        {t('channels.publicationNextPage')}
      </Button>
    )}
  </div>
);

const RollbackReport = ({ report }: { report: RollbackPreview }) => (
  <>
    <ul>
      {report.targets.map(target => (
        <li key={target.id}>
          {target.name} ·{' '}
          {t('channels.rollbackCounts', {
            restores: format().number(target.restores),
            removals: format().number(target.unpublishes),
            blockers: format().number(target.blockers)
          })}
        </li>
      ))}
    </ul>
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>{t('channels.publicationTargets')}</TableHead>
          <TableHead>{t('common.name')}</TableHead>
          <TableHead>{t('common.status')}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {report.rows.map((row, index) => (
          <TableRow
            key={JSON.stringify([
              row.target_id,
              row.product_id,
              row.operation?.entity_id,
              row.blocker,
              index
            ])}
          >
            <TableCell>
              {report.targets.find(target => target.id === row.target_id)?.name ?? ''}
            </TableCell>
            <TableCell>
              {row.product_id === null ? '' : (report.titles[row.product_id] ?? row.product_id)}
              {row.operation && row.operation.entity_id !== row.product_id && (
                <div>{row.operation.entity_id}</div>
              )}
            </TableCell>
            <TableCell>
              {row.blocker && t(`channels.rollback_${row.blocker}`)}
              {row.operation && (
                <>
                  {t(`channels.rollback_${row.operation.operation}`)}
                  {row.operation.values && (
                    <pre>{JSON.stringify(row.operation.values, null, 2)}</pre>
                  )}
                </>
              )}
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  </>
);

export const RollbackDetails = ({
  release,
  openSource
}: {
  release: Release & { rollback: NonNullable<Release['rollback']> };
  openSource: (id: string) => void;
}) => {
  const workspace = useWorkspaceId();
  const [offset, setOffset] = useState(0);
  const args = { workspace, channel: release.channel, id: release.id };
  const report = useQuery({
    queryKey: ['rollback-details', args, offset],
    queryFn: () => api.releases.rollback.details({ ...args, offset, limit: PAGE })
  });
  return (
    <>
      <Button variant="ghost" onClick={() => openSource(release.rollback.source_id)}>
        {t('channels.rollbackSource')}
      </Button>
      <p>{t('channels.rollbackReason')}</p>
      <blockquote>{release.rollback.reason}</blockquote>
      {report.error && <p role="alert">{errorMessage(report.error)}</p>}
      {report.data && (
        <>
          <RollbackReport report={report.data} />
          <PageButtons offset={offset} total={report.data.total} setOffset={setOffset} />
        </>
      )}
    </>
  );
};

export const RollbackPanel = ({
  release,
  onCreated
}: {
  release: Release;
  onCreated: (id: string) => void;
}) => {
  const workspace = useWorkspaceId();
  const client = useQueryClient();
  const [products, setProducts] = useState<string[] | null>(null);
  const [targets, setTargets] = useState<string[] | null>(null);
  const [scopeOffset, setScopeOffset] = useState(0);
  const [offset, setOffset] = useState(0);
  const [reason, setReason] = useState('');
  const reasonId = useId();
  const [requestKey, setRequestKey] = useState(() => crypto.randomUUID());
  const args = { workspace, channel: release.channel, id: release.id };
  const selection: RollbackSelection = {
    target_ids: targets ?? undefined,
    product_ids: products ?? undefined
  };
  const browsing = useQuery({
    queryKey: ['rollback-preview', args, {}, scopeOffset],
    queryFn: () =>
      api.releases.rollback.preview({ ...args, selection: {}, offset: scopeOffset, limit: PAGE })
  });
  const valid = targets?.length !== 0 && products?.length !== 0;
  const preview = useQuery({
    queryKey: ['rollback-preview', args, selection, offset],
    queryFn: () => api.releases.rollback.preview({ ...args, selection, offset, limit: PAGE }),
    enabled: valid
  });
  const send = useMutation({
    mutationFn: (fingerprint: string) =>
      api.releases.rollback.create({
        ...args,
        selection,
        fingerprint,
        reason,
        request_key: requestKey
      }),
    onSuccess: async result => {
      await client.invalidateQueries({ queryKey: ['releases', workspace, release.channel] });
      onCreated(result.id);
    },
    onError: error => {
      if (error instanceof ORPCError && error.status === 409) void preview.refetch();
    }
  });
  const report = preview.data;
  const pageProducts = [
    ...new Set(
      browsing.data?.rows.flatMap(row => (row.product_id === null ? [] : [row.product_id]))
    )
  ];
  const choices = browsing.data?.targets ?? [];
  const ready =
    report?.targets.some(target => target.restores + target.unpublishes > 0) &&
    report.blockers === 0;
  const changed = () => {
    setOffset(0);
    setRequestKey(crypto.randomUUID());
    send.reset();
  };
  const failure = send.error ?? preview.error ?? browsing.error;
  return (
    <>
      <h3>{t('channels.rollbackRelease')}</h3>
      {failure && <p role="alert">{errorMessage(failure)}</p>}
      <fieldset disabled={send.isPending}>
        <legend>{t('channels.publicationTargets')}</legend>
        {choices.map(target => (
          <label key={target.id}>
            <input
              type="checkbox"
              checked={targets?.includes(target.id) ?? true}
              onChange={event => {
                const current = targets ?? choices.map(item => item.id);
                setTargets(
                  event.target.checked
                    ? [...current, target.id]
                    : current.filter(id => id !== target.id)
                );
                changed();
              }}
            />
            {target.name}
          </label>
        ))}
      </fieldset>
      <fieldset disabled={send.isPending}>
        <legend>{t('channels.rollbackProducts')}</legend>
        <label>
          <input
            type="checkbox"
            checked={products === null}
            onChange={event => {
              setProducts(event.target.checked ? null : []);
              changed();
            }}
          />
          {t('channels.rollbackAllProducts')}
        </label>
        {products !== null &&
          pageProducts.map(id => (
            <label key={id}>
              <input
                type="checkbox"
                checked={products.includes(id)}
                onChange={event => {
                  setProducts(
                    event.target.checked ? [...products, id] : products.filter(item => item !== id)
                  );
                  changed();
                }}
              />
              {browsing.data?.titles[id] ?? id}
            </label>
          ))}
        {products !== null && browsing.data && (
          <PageButtons
            offset={scopeOffset}
            total={browsing.data.total}
            setOffset={setScopeOffset}
          />
        )}
      </fieldset>
      {valid && report && (
        <>
          <RollbackReport report={report} />
          <PageButtons offset={offset} total={report.total} setOffset={setOffset} />
        </>
      )}
      <Field>
        <FieldLabel htmlFor={reasonId}>{t('channels.rollbackReason')}</FieldLabel>
        <textarea
          id={reasonId}
          disabled={send.isPending}
          value={reason}
          maxLength={1000}
          onChange={event => {
            setReason(event.target.value);
            setRequestKey(crypto.randomUUID());
            send.reset();
          }}
        />
      </Field>
      <Button
        disabled={!ready || preview.isFetching || send.isPending || reason.trim() === ''}
        onClick={() => {
          if (report) send.mutate(report.fingerprint);
        }}
      >
        {t('channels.rollbackSubmit')}
      </Button>
    </>
  );
};
