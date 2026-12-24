import { placeParts } from '../catalog/contentScope';
import { catalogsQuery } from '../catalogs/catalogQueries';
import {
  AI_ANOMALY_KIND,
  ANOMALY_APPLY_MAX,
  type AnomalyKind,
  anomalyKinds
} from '@hyllahq/api-types/anomaliesContract';
import { Button } from '@hyllahq/components/Button';
import { Checkbox } from '@hyllahq/components/Checkbox';
import { Select, SelectContent, SelectItem, SelectTrigger } from '@hyllahq/components/Select';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@hyllahq/components/Table';
import { useToast } from '@hyllahq/components/Toast';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import { attributesQuery, errorMessage } from '../attributes/attributeQueries';
import { useCan, useCanSomewhere, useMustPropose } from '../auth/workspaceAccess';
import { channelsQuery } from '../channels/channelQueries';
import { entityTypesQuery } from '../entities/entityTypeQueries';
import { format, t } from '../i18n/i18n';
import { api } from '../lib/apiClient';
import { localesQuery } from '../locales/localeQueries';
import { PageHeader } from '../routes/PageHeader';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import styles from './AnomaliesPage.module.css';
import { anomalyReason, flaggedValue, proposedValue } from './anomalyFormat';
import { type AnomalyFilters, anomaliesQuery, PAGE_SIZE } from './anomalyQueries';

const kindLabel = (kind: AnomalyKind) =>
  ({
    outlier: t('anomalies.outlier'),
    spelling_variant: t('anomalies.spellingVariant'),
    sibling_mismatch: t('anomalies.siblingMismatch'),
    semantic_mismatch: t('anomalies.semanticMismatch')
  })[kind];

const Filter = ({
  label,
  value,
  items,
  onChange
}: {
  label: string;
  value: string;
  items: { value: string; label: string }[];
  onChange: (value: string) => void;
}) => (
  <Select items={items} value={value} onValueChange={next => onChange(String(next))}>
    <SelectTrigger aria-label={label} size="sm" />
    <SelectContent>
      {items.map(item => (
        <SelectItem key={item.value} value={item.value}>
          {item.label}
        </SelectItem>
      ))}
    </SelectContent>
  </Select>
);

/** The suspicious values the last scan found, to open, fix, dismiss or restore. */
export const AnomaliesPage = () => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  const toasts = useToast();
  const canScan = useCan('schema.edit');
  const proposals = useMustPropose();
  const canReview = useCanSomewhere('data.edit');
  const [filters, setFilters] = useState<AnomalyFilters>({
    status: 'open',
    kind: '',
    entityTypeId: '',
    attributeId: '',
    page: 1
  });
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  /** Why the last fix of each finding failed */
  const [errors, setErrors] = useState<Readonly<Record<string, string>>>({});
  const list = useQuery(anomaliesQuery(workspace, filters));
  const attributes = useQuery(attributesQuery(workspace));
  const entityTypes = useQuery(entityTypesQuery(workspace));
  const catalogs = useQuery(catalogsQuery(workspace));
  const channels = useQuery(channelsQuery(workspace));
  const locales = useQuery(localesQuery(workspace));
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['anomalies', workspace] });

  const scan = useMutation({
    mutationFn: () => api.anomalies.scan({ workspace }),
    onSuccess: refresh
  });
  const review = useMutation({
    mutationFn: (ids: string[]) =>
      filters.status === 'open'
        ? api.anomalies.dismiss({ workspace, ids })
        : api.anomalies.restore({ workspace, ids }),
    onSuccess: () => {
      setSelected(new Set());
      return refresh();
    }
  });

  const apply = useMutation({
    mutationFn: (ids: string[]) => api.anomalies.apply({ workspace, ids }),
    onSuccess: ({ results }) => {
      const failed = results.filter(result => result.status === 'failed');
      const applied = results.filter(result => result.status === 'applied').length;
      const proposed = results.filter(result => result.status === 'proposed').length;
      setErrors(Object.fromEntries(failed.map(result => [result.id, result.error ?? ''])));
      setSelected(new Set());
      if (applied > 0) toasts.add({ title: t('anomalies.applied', { count: applied }) });
      if (proposed > 0) toasts.add({ title: t('anomalies.proposed', { count: proposed }) });
      if (failed.length > 0) {
        toasts.add({ title: t('anomalies.failed', { count: failed.length }), type: 'danger' });
      }
    },
    // Fixes change values, or make change requests
    onSettled: () =>
      Promise.all([
        refresh(),
        queryClient.invalidateQueries({ queryKey: ['values', workspace] }),
        queryClient.invalidateQueries({ queryKey: ['entities'] }),
        queryClient.invalidateQueries({ queryKey: ['change-requests', workspace] })
      ])
  });

  /** Another set of rows, so what was selected no longer applies. */
  const show = (change: Partial<AnomalyFilters>) => {
    setFilters(current => ({ ...current, page: 1, ...change }));
    setSelected(new Set());
  };

  const items = list.data?.items ?? [];
  const total = list.data?.total ?? 0;
  // Rows that are gone, as after a scan, are no longer selected
  const chosen = items.filter(item => selected.has(item.id)).map(item => item.id);
  const fixable =
    filters.status === 'open'
      ? items
          .filter(item => selected.has(item.id) && item.detail.fix !== undefined)
          .slice(0, ANOMALY_APPLY_MAX)
          .map(item => item.id)
      : [];
  const busy = review.isPending || apply.isPending;
  const showFixes = filters.status === 'open' && items.some(item => item.detail.fix !== undefined);
  const scanning = scan.isPending || (list.data?.scanning ?? false);
  const failure = list.error ?? attributes.error ?? scan.error ?? review.error ?? apply.error;

  // Reviewing the last rows of a page can leave it past the end
  if (list.data && !list.isPlaceholderData && items.length === 0 && filters.page > 1) {
    show({ page: Math.max(1, Math.ceil(total / PAGE_SIZE)) });
  }

  return (
    <div className={styles.page}>
      <PageHeader
        eyebrow={t('navigation.dataQuality')}
        title={t('anomalies.title')}
        subtitle={t('anomalies.subtitle')}
      >
        {canScan && (
          <Button
            type="button"
            variant="outline"
            tone="neutral"
            disabled={scanning}
            onClick={() => scan.mutate()}
          >
            {scanning ? t('anomalies.scanning') : t('anomalies.scanNow')}
          </Button>
        )}
      </PageHeader>
      {list.data && (
        <p className={styles.muted} role="status">
          {list.data.scanned_at === null
            ? t('anomalies.neverScanned')
            : t('anomalies.lastScanned', { time: format().dateTime(list.data.scanned_at) })}
        </p>
      )}
      {!scanning && list.data?.ai && list.data.ai.waiting > 0 && (
        <p className={styles.muted}>{t('anomalies.waiting', { count: list.data.ai.waiting })}</p>
      )}
      <div className={styles.filters}>
        <Filter
          label={t('anomalies.status')}
          value={filters.status}
          items={[
            { value: 'open', label: t('anomalies.open') },
            { value: 'dismissed', label: t('anomalies.dismissed') }
          ]}
          onChange={status => show({ status: status as AnomalyFilters['status'] })}
        />
        <Filter
          label={t('anomalies.kind')}
          value={filters.kind}
          items={[
            { value: '', label: t('anomalies.allKinds') },
            ...anomalyKinds.map(kind => ({ value: kind, label: kindLabel(kind) }))
          ]}
          onChange={kind => show({ kind: kind as AnomalyFilters['kind'] })}
        />
        <Filter
          label={t('common.entityType')}
          value={filters.entityTypeId}
          items={[
            { value: '', label: t('anomalies.allEntityTypes') },
            ...(entityTypes.data ?? []).map(type => ({ value: type.id, label: type.label }))
          ]}
          onChange={entityTypeId => show({ entityTypeId })}
        />
        <Filter
          label={t('common.attribute')}
          value={filters.attributeId}
          items={[
            { value: '', label: t('anomalies.allAttributes') },
            ...(attributes.data ?? [])
              .filter(attribute => !attribute.archived)
              .map(attribute => ({ value: attribute.id, label: attribute.label }))
          ]}
          onChange={attributeId => show({ attributeId })}
        />
        {canReview && showFixes && (
          <Button
            type="button"
            size="sm"
            disabled={fixable.length === 0 || busy}
            onClick={() => apply.mutate(fixable)}
          >
            {t('anomalies.applyFixes', { count: fixable.length })}
          </Button>
        )}
        {canReview && items.length > 0 && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            tone="neutral"
            disabled={chosen.length === 0 || busy}
            onClick={() => review.mutate(chosen)}
          >
            {filters.status === 'open'
              ? t('anomalies.dismiss', { count: chosen.length })
              : t('anomalies.restore', { count: chosen.length })}
          </Button>
        )}
      </div>
      {failure && <p role="alert">{errorMessage(failure)}</p>}
      {list.isPending && <p className={styles.muted}>{t('common.loading')}</p>}
      {list.data && total === 0 && (
        <p className={styles.muted}>
          {filters.status === 'open' ? t('anomalies.nothingOpen') : t('anomalies.nothingDismissed')}
        </p>
      )}
      {items.length > 0 && (
        <Table>
          <TableHeader>
            <TableRow>
              {canReview && (
                <TableHead>
                  <Checkbox
                    size="sm"
                    aria-label={t('anomalies.selectAll')}
                    checked={chosen.length === items.length}
                    indeterminate={chosen.length > 0 && chosen.length < items.length}
                    onCheckedChange={checked =>
                      setSelected(new Set(checked ? items.map(item => item.id) : []))
                    }
                  />
                </TableHead>
              )}
              <TableHead>{t('common.record')}</TableHead>
              <TableHead>{t('common.attribute')}</TableHead>
              <TableHead>{t('anomalies.value')}</TableHead>
              <TableHead>{t('anomalies.kind')}</TableHead>
              <TableHead>{t('anomalies.why')}</TableHead>
              {showFixes && <TableHead>{t('anomalies.proposedFix')}</TableHead>}
            </TableRow>
          </TableHeader>
          <TableBody>
            {items.map(item => {
              const attribute = attributes.data?.find(a => a.id === item.attribute_id);
              const label = attribute?.label ?? item.attribute_id;
              const record = item.title ?? item.entity_id;
              const scope = [
                ...placeParts({ ...item, locale: '' }, catalogs.data, channels.data),
                locales.data?.find(l => l.code === item.locale)?.label ?? item.locale
              ].filter(part => part !== '');
              const fix = proposedValue(item, attribute);
              const mustPropose =
                proposals.all ||
                (attribute?.group_ids.some(group => proposals.attributeGroups.includes(group)) ??
                  false);
              const related = attributes.data?.find(a => a.id === item.related_attribute_id);
              return (
                <TableRow key={item.id}>
                  {canReview && (
                    <TableCell>
                      <Checkbox
                        size="sm"
                        aria-label={t('anomalies.select', { record, attribute: label })}
                        checked={selected.has(item.id)}
                        onCheckedChange={checked =>
                          setSelected(current => {
                            const next = new Set(current);
                            if (checked) next.add(item.id);
                            else next.delete(item.id);
                            return next;
                          })
                        }
                      />
                    </TableCell>
                  )}
                  <TableCell>
                    <Link
                      to="/$workspace/catalog/$entityTypeId/$entityId"
                      params={{
                        workspace,
                        entityTypeId: item.entity_type_id,
                        entityId: item.entity_id
                      }}
                    >
                      {record}
                    </Link>
                  </TableCell>
                  <TableCell>
                    {label}
                    {scope.length > 0 && <span className={styles.scope}>{scope.join(', ')}</span>}
                  </TableCell>
                  <TableCell>{flaggedValue(item, attribute)}</TableCell>
                  <TableCell>
                    {kindLabel(item.kind)}
                    {item.kind === AI_ANOMALY_KIND && (
                      <span
                        className={styles.badge}
                        title={item.detail.model ?? t('anomalies.foundByAi')}
                      >
                        {t('anomalies.ai')}
                      </span>
                    )}
                  </TableCell>
                  <TableCell>
                    {anomalyReason(item, attribute)}
                    {related && (
                      <span className={styles.scope}>
                        {t('anomalies.contradicts', { attribute: related.label })}
                      </span>
                    )}
                  </TableCell>
                  {showFixes && (
                    <TableCell>
                      {fix !== null && (
                        <div className={styles.fix}>
                          <span>
                            <del>{flaggedValue(item, attribute)}</del> → <ins>{fix}</ins>
                          </span>
                          {canReview && (
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              disabled={busy}
                              aria-label={
                                mustPropose
                                  ? t('anomalies.proposeTo', { record, attribute: label })
                                  : t('anomalies.applyTo', { record, attribute: label })
                              }
                              onClick={() => apply.mutate([item.id])}
                            >
                              {mustPropose ? t('anomalies.propose') : t('anomalies.apply')}
                            </Button>
                          )}
                          {errors[item.id] !== undefined && (
                            <p className={styles.error} role="alert">
                              {errors[item.id]}
                            </p>
                          )}
                        </div>
                      )}
                    </TableCell>
                  )}
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      )}
      {total > PAGE_SIZE && (
        <div className={styles.filters}>
          <Button
            type="button"
            variant="outline"
            tone="neutral"
            size="sm"
            disabled={filters.page === 1}
            onClick={() => show({ page: filters.page - 1 })}
          >
            {t('anomalies.previous')}
          </Button>
          <span className={styles.muted}>
            {t('anomalies.range', {
              from: (filters.page - 1) * PAGE_SIZE + 1,
              to: Math.min(filters.page * PAGE_SIZE, total),
              total
            })}
          </span>
          <Button
            type="button"
            variant="outline"
            tone="neutral"
            size="sm"
            disabled={filters.page * PAGE_SIZE >= total}
            onClick={() => show({ page: filters.page + 1 })}
          >
            {t('anomalies.next')}
          </Button>
        </div>
      )}
    </div>
  );
};
