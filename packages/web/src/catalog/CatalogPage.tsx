import { type EntityStatus, entityStatuses } from '@hyllahq/api-types/entitiesContract';
import { Button } from '@hyllahq/components/Button';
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
import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { entityTypesQuery } from '../entities/entityTypeQueries';
import { PageHeader } from '../routes/PageHeader';
import styles from './CatalogPage.module.css';
import { PAGE_SIZE, entitySearchQuery } from './entitySearchQueries';

export type CatalogSearch = { q?: string; status?: EntityStatus; page?: number };

const ALL = 'all';
const SEARCH_DELAY_MS = 300;

const statusLabel = (status: EntityStatus) => status.charAt(0).toUpperCase() + status.slice(1);

/** The root records of one entity type, paged and searchable. The URL holds the page and filters. */
export const CatalogPage = ({
  entityTypeId,
  search,
  onSearchChange
}: {
  entityTypeId: string;
  search: CatalogSearch;
  onSearchChange: (search: CatalogSearch) => void;
}) => {
  const entityTypes = useQuery(entityTypesQuery);
  const entityType = entityTypes.data?.find(type => type.id === entityTypeId);
  const q = search.q ?? '';
  const page = search.page ?? 1;
  const records = useQuery(entitySearchQuery({ entityTypeId, q, status: search.status, page }));

  // The box keeps what is typed; the URL, and so the query, follows after a pause
  const [typed, setTyped] = useState(q);
  useEffect(() => setTyped(q), [q]);
  useEffect(() => {
    if (typed === q) return;
    const timer = setTimeout(
      () => onSearchChange({ ...search, q: typed === '' ? undefined : typed, page: undefined }),
      SEARCH_DELAY_MS
    );
    return () => clearTimeout(timer);
  }, [typed, q, search, onSearchChange]);

  if (!entityType) return null;

  const total = records.data?.total ?? 0;
  const first = total === 0 ? 0 : (page - 1) * PAGE_SIZE + 1;
  const last = Math.min(page * PAGE_SIZE, total);
  const goTo = (next: number) => onSearchChange({ ...search, page: next <= 1 ? undefined : next });

  return (
    <div className={styles.page}>
      <PageHeader
        eyebrow="Products"
        title={entityType.label}
        subtitle={records.data ? `${total} records` : undefined}
      />
      <div className={styles.toolbar}>
        <Input
          className={styles.search}
          type="search"
          aria-label="Search records"
          placeholder="Search by name, identifier or id"
          value={typed}
          onChange={event => setTyped(event.target.value)}
        />
        <Select
          value={search.status ?? ALL}
          onValueChange={value =>
            onSearchChange({
              ...search,
              status: value === ALL ? undefined : (value as EntityStatus),
              page: undefined
            })
          }
        >
          <SelectTrigger aria-label="Status" />
          <SelectContent>
            <SelectItem value={ALL}>All statuses</SelectItem>
            {entityStatuses.map(status => (
              <SelectItem key={status} value={status}>
                {statusLabel(status)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      {records.error && <p role="alert">{errorMessage(records.error)}</p>}
      {records.data && (
        <>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Record</TableHead>
                <TableHead>Family</TableHead>
                {records.data.columns.map(column => (
                  <TableHead key={column.attribute_id}>{column.label}</TableHead>
                ))}
                <TableHead>Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {records.data.items.map(({ entity, title, family_label, values }) => (
                <TableRow key={entity.id}>
                  <TableCell>{title}</TableCell>
                  <TableCell>{family_label}</TableCell>
                  {records.data.columns.map(column => (
                    <TableCell key={column.attribute_id}>
                      {values[column.attribute_id] ?? <span className={styles.muted}>-</span>}
                    </TableCell>
                  ))}
                  <TableCell>{statusLabel(entity.status)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          {total === 0 && (
            <p className={styles.muted}>
              {q === '' && search.status === undefined
                ? 'There are no records of this type yet.'
                : 'No records match.'}
            </p>
          )}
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
        </>
      )}
    </div>
  );
};
