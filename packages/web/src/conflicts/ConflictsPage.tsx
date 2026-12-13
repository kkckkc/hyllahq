import { conflictStatuses, type ValueConflict } from '@hyllahq/api-types/conflictsContract';
import { Button } from '@hyllahq/components/Button';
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
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { errorMessage } from '../attributes/attributeQueries';
import { useCanSomewhere } from '../auth/workspaceAccess';
import { displayValue } from '../catalog/levelAttributes';
import { describeProvenance, sourceLabel } from '../catalog/valueProvenance';
import { PageHeader } from '../routes/PageHeader';
import { conflictScope, resolutionActions, resolvedMessage, statusLabels } from './conflictFormat';
import {
  CONFLICT_PAGE_SIZE,
  type ConflictsSearch,
  conflictsQuery,
  useResolveConflict
} from './conflictQueries';
import styles from './ConflictsPage.module.css';
import { useWorkspaceId } from '../workspaces/currentWorkspace';

const Written = ({ provenance }: { provenance: ValueConflict['manual_provenance'] }) => {
  if (!provenance) return null;
  const details = describeProvenance(provenance);
  return (
    <span className={styles.muted} title={details.at}>
      {details.writer}, {details.when}
    </span>
  );
};

/** One conflict: the record and attribute, both values, and the ways to settle it. */
const ConflictRow = ({
  conflict,
  canResolve,
  pending,
  onResolve
}: {
  conflict: ValueConflict;
  canResolve: boolean;
  pending: boolean;
  onResolve: (resolution: (typeof resolutionActions)[number]['resolution']) => void;
}) => {
  const workspace = useWorkspaceId();
  const scope = conflictScope(conflict);
  return (
    <TableRow>
      <TableCell>
        <Link
          to="/$workspace/catalog/$entityTypeId/$entityId"
          params={{
            workspace,
            entityTypeId: conflict.entity.entity_type_id,
            entityId: conflict.entity.id
          }}
        >
          {conflict.entity.title}
        </Link>
      </TableCell>
      <TableCell>
        {conflict.attribute.label}
        {scope && <span className={styles.muted}> · {scope}</span>}
      </TableCell>
      <TableCell>
        <div className={styles.value}>
          <span>{displayValue(conflict.manual_value)}</span>
          <Written provenance={conflict.manual_provenance} />
        </div>
      </TableCell>
      <TableCell>
        <div className={styles.value}>
          <span>{displayValue(conflict.upstream_value)}</span>
          <span className={styles.muted}>
            {sourceLabel(conflict.source)}
            {conflict.job && (
              <>
                {' · '}
                <Link to="/$workspace/jobs" params={{ workspace }} search={{ run: conflict.job }}>
                  View import
                </Link>
              </>
            )}
          </span>
        </div>
      </TableCell>
      <TableCell>
        {conflict.status === 'open' ? (
          canResolve && (
            <div className={styles.actions}>
              {resolutionActions.map(action => (
                <Button
                  key={action.resolution}
                  variant={action.resolution === 'dismiss' ? 'ghost' : 'outline'}
                  tone="neutral"
                  size="sm"
                  title={action.hint}
                  disabled={pending}
                  onClick={() => onResolve(action.resolution)}
                >
                  {action.label}
                </Button>
              ))}
            </div>
          )
        ) : (
          <span className={styles.muted}>
            {statusLabels[conflict.status]}
            {conflict.resolved_by && ` by ${conflict.resolved_by.name}`}
          </span>
        )}
      </TableCell>
    </TableRow>
  );
};

/**
 * Upstream changes that hit values set by hand, across all records. Nothing set by hand is
 * overwritten unseen: each stays here until someone uses the upstream value, keeps their own, or
 * dismisses it.
 */
export const ConflictsPage = ({
  search,
  onSearchChange
}: {
  search: ConflictsSearch;
  onSearchChange: (search: ConflictsSearch) => void;
}) => {
  const workspace = useWorkspaceId();
  const toasts = useToast();
  const canResolve = useCanSomewhere('data.edit');
  const conflicts = useQuery(conflictsQuery(workspace, search));
  const resolve = useResolveConflict();

  const status = search.status ?? 'open';
  const page = search.page ?? 1;
  const total = conflicts.data?.total ?? 0;
  const first = total === 0 ? 0 : (page - 1) * CONFLICT_PAGE_SIZE + 1;
  const last = Math.min(page * CONFLICT_PAGE_SIZE, total);
  const goTo = (next: number) => onSearchChange({ ...search, page: next <= 1 ? undefined : next });

  const onResolve = (
    conflict: ValueConflict,
    resolution: (typeof resolutionActions)[number]['resolution']
  ) =>
    resolve.mutate(
      { id: conflict.id, resolution, revision: conflict.revision },
      {
        onSuccess: () => toasts.add({ title: resolvedMessage(resolution, conflict.source) }),
        onError: error =>
          toasts.add({
            title: 'Could not resolve the conflict',
            description: errorMessage(error),
            type: 'danger'
          })
      }
    );

  return (
    <div className={styles.page}>
      <PageHeader
        eyebrow="Data in & out"
        title="Conflicts"
        subtitle="Upstream changes to values set by hand. Both values are kept until you decide which one to use."
      />
      {conflicts.error && <p role="alert">{errorMessage(conflicts.error)}</p>}

      <div className={styles.filters}>
        <Select
          items={conflictStatuses.map(value => ({
            value,
            label: statusLabels[value]
          }))}
          value={status}
          onValueChange={value =>
            onSearchChange({
              ...search,
              status: value === 'open' ? undefined : (value as ConflictsSearch['status']),
              page: undefined
            })
          }
        >
          <SelectTrigger aria-label="Status" size="sm" />
          <SelectContent>
            {conflictStatuses.map(value => (
              <SelectItem key={value} value={value}>
                {statusLabels[value]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {search.job && (
          <Button
            variant="ghost"
            tone="neutral"
            size="sm"
            onClick={() => onSearchChange({ ...search, job: undefined, page: undefined })}
          >
            Show every import
          </Button>
        )}
      </div>

      {conflicts.data && (
        <>
          {total === 0 ? (
            <p className={styles.muted}>
              {status === 'open' ? 'Nothing to review.' : 'No conflicts match.'}
            </p>
          ) : (
            <Table aria-label="Conflicts">
              <TableHeader>
                <TableRow>
                  <TableHead>Record</TableHead>
                  <TableHead>Attribute</TableHead>
                  <TableHead>Set by hand</TableHead>
                  <TableHead>Upstream</TableHead>
                  <TableHead>
                    <span className={styles.visuallyHidden}>Actions</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {conflicts.data.items.map(conflict => (
                  <ConflictRow
                    key={conflict.id}
                    conflict={conflict}
                    canResolve={canResolve}
                    pending={resolve.isPending}
                    onResolve={resolution => onResolve(conflict, resolution)}
                  />
                ))}
              </TableBody>
            </Table>
          )}
          {total > CONFLICT_PAGE_SIZE && (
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
          )}
        </>
      )}
    </div>
  );
};
