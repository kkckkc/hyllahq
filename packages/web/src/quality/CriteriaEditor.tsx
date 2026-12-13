import type { QualityCriterion } from '@hyllahq/api-types/qualityContract';
import { Button } from '@hyllahq/components/Button';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@hyllahq/components/Table';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { assetRolesQuery } from '../assets/entityAssetQueries';
import { attributesQuery, errorMessage } from '../attributes/attributeQueries';
import { channelsQuery } from '../entities/entityTypeQueries';
import styles from '../entities/EntityTypesPage.module.css';
import { api } from '../lib/apiClient';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { CriterionDialog } from './CriterionDialog';
import { describeCriterion } from './qualityFormat';
import { criteriaQuery } from './qualityQueries';

/** What the records of an entity type are scored on. Changes are saved at once. */
export const CriteriaEditor = ({
  entityTypeId,
  editable
}: {
  entityTypeId: string;
  editable: boolean;
}) => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  const criteria = useQuery(criteriaQuery(workspace, entityTypeId));
  const attributes = useQuery(attributesQuery(workspace));
  const channels = useQuery(channelsQuery(workspace));
  const roles = useQuery(assetRolesQuery(workspace));
  /** The criterion being changed, or null for a new one; undefined while the dialog is closed */
  const [editing, setEditing] = useState<QualityCriterion | null>();
  const remove = useMutation({
    mutationFn: (id: string) => api.quality.deleteCriterion({ workspace, id }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['quality', workspace] })
  });

  const names = {
    attribute: (id: string) => attributes.data?.find(a => a.id === id)?.label ?? id,
    role: (code: string) => roles.data?.find(r => r.code === code)?.label ?? code
  };
  const channelLabel = (code: string | null) =>
    code === null
      ? 'Every channel'
      : (channels.data?.find(channel => channel.code === code)?.label ?? code);
  const failure = criteria.error ?? remove.error;

  return (
    <section aria-labelledby="quality-criteria" className={styles.section}>
      <h2 id="quality-criteria">Quality criteria</h2>
      <p className={styles.muted}>
        Records of this type are scored from 0 to 100% on these, per channel and locale. A heavier
        criterion counts for more.
      </p>
      {failure && <p role="alert">{errorMessage(failure)}</p>}
      {(criteria.data?.length ?? 0) > 0 && (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Criterion</TableHead>
              <TableHead>Channel</TableHead>
              <TableHead align="end">Weight</TableHead>
              {editable && <TableHead align="end">Actions</TableHead>}
            </TableRow>
          </TableHeader>
          <TableBody>
            {criteria.data?.map(criterion => {
              const description = describeCriterion(criterion, names);
              return (
                <TableRow key={criterion.id}>
                  <TableCell>{description}</TableCell>
                  <TableCell>{channelLabel(criterion.channel)}</TableCell>
                  <TableCell align="end">{criterion.weight}</TableCell>
                  {editable && (
                    <TableCell align="end">
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        tone="neutral"
                        aria-label={`Change ${description}`}
                        onClick={() => setEditing(criterion)}
                      >
                        Change
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        tone="neutral"
                        aria-label={`Remove ${description}`}
                        disabled={remove.isPending}
                        onClick={() => remove.mutate(criterion.id)}
                      >
                        Remove
                      </Button>
                    </TableCell>
                  )}
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      )}
      {editable && (
        <div>
          <Button type="button" variant="outline" tone="neutral" onClick={() => setEditing(null)}>
            Add criterion
          </Button>
        </div>
      )}
      {editing !== undefined && (
        <CriterionDialog
          entityTypeId={entityTypeId}
          criterion={editing}
          onClose={() => setEditing(undefined)}
        />
      )}
    </section>
  );
};
