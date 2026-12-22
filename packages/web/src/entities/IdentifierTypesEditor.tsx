import type { IdentifierType } from '@hyllahq/api-types/identifierTypes';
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
import { useId, useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { t } from '../i18n/i18n';
import { api } from '../lib/apiClient';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import styles from './EntityTypesPage.module.css';
import { entityTypesQuery, identifierTypesQuery } from './entityTypeQueries';
import { IdentifierTypeDialog, identifierFormatLabel } from './IdentifierTypeDialog';
import { IdentifierUseDialog } from './IdentifierUseDialog';

/** The external identifiers records of an entity type can have. Changes are saved at once. */
export const IdentifierTypesEditor = ({
  entityTypeId,
  editable
}: {
  entityTypeId: string;
  editable: boolean;
}) => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  const headingId = useId();
  const types = useQuery(identifierTypesQuery(workspace, entityTypeId));
  /** The type being changed, or null for a new one; undefined while the dialog is closed */
  const [editing, setEditing] = useState<IdentifierType | null>();
  const [inspecting, setInspecting] = useState<IdentifierType | null>(null);
  const remove = useMutation({
    mutationFn: (code: string) =>
      api.identifierTypes.delete({ workspace, entity_type_id: entityTypeId, code }),
    // Also when it is refused, as the use shown is then out of date
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: entityTypesQuery(workspace).queryKey })
  });
  const failure = types.error ?? remove.error;

  return (
    <section aria-labelledby={headingId} className={styles.section}>
      <h2 id={headingId}>{t('entities.identifierTypes')}</h2>
      <p className={styles.muted}>{t('entities.identifierTypesHint')}</p>
      {failure && <p role="alert">{errorMessage(failure)}</p>}
      {(types.data?.length ?? 0) > 0 && (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('common.name')}</TableHead>
              <TableHead>{t('common.code')}</TableHead>
              <TableHead>{t('common.format')}</TableHead>
              <TableHead align="end">{t('common.records')}</TableHead>
              {editable && <TableHead align="end">{t('common.actions')}</TableHead>}
            </TableRow>
          </TableHeader>
          <TableBody>
            {types.data?.map(type => (
              <TableRow key={type.code}>
                <TableCell>{type.label}</TableCell>
                <TableCell>
                  <code>{type.code}</code>
                </TableCell>
                <TableCell>{identifierFormatLabel(type.format)}</TableCell>
                <TableCell align="end">
                  {type.usage_count === 0 ? (
                    type.usage_count
                  ) : (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      tone="neutral"
                      aria-label={t('entities.showRecordsWithIdentifier', {
                        count: type.usage_count,
                        label: type.label
                      })}
                      onClick={() => setInspecting(type)}
                    >
                      {type.usage_count}
                    </Button>
                  )}
                </TableCell>
                {editable && (
                  <TableCell align="end">
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      tone="neutral"
                      aria-label={t('entities.changeIdentifierType', { label: type.label })}
                      onClick={() => setEditing(type)}
                    >
                      {t('common.change')}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      tone="neutral"
                      aria-label={t('entities.removeIdentifierType', { label: type.label })}
                      disabled={remove.isPending || type.usage_count > 0}
                      onClick={() => remove.mutate(type.code)}
                    >
                      {t('common.remove')}
                    </Button>
                  </TableCell>
                )}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      {editable && types.data?.some(type => type.usage_count > 0) && (
        <p className={styles.muted}>{t('entities.usedIdentifierTypesStay')}</p>
      )}
      {editable && (
        <div>
          <Button type="button" variant="outline" tone="neutral" onClick={() => setEditing(null)}>
            {t('entities.addIdentifierType')}
          </Button>
        </div>
      )}
      {editing !== undefined && (
        <IdentifierTypeDialog
          entityTypeId={entityTypeId}
          identifierType={editing}
          onClose={() => setEditing(undefined)}
        />
      )}
      {inspecting && (
        <IdentifierUseDialog
          entityTypeId={entityTypeId}
          identifierType={inspecting}
          onClose={() => setInspecting(null)}
        />
      )}
    </section>
  );
};
