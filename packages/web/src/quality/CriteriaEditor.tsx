import { t } from '../i18n/i18n';
import type { QualityCriterion } from '@hyllahq/api-types/qualityContract';
import { Button } from '@hyllahq/components/Button';
import { MoreIcon, PlusIcon, TrashIcon } from '@hyllahq/components/icons';
import { Menu, MenuContent, MenuItem, MenuTrigger } from '@hyllahq/components/Menu';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@hyllahq/components/Table';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { assetRolesQuery } from '../assets/entityAssetQueries';
import { attributesQuery, errorMessage } from '../attributes/attributeQueries';
import { channelsQuery } from '../entities/entityTypeQueries';
import styles from '../entities/EntityTypesPage.module.css';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { CriterionDialog } from './CriterionDialog';
import { describeCriterion } from './qualityFormat';
import { newCriterion } from './criteriaDraft';

/**
 * What the records of an entity type are scored on. Changes go to the draft of the entity type and
 * are written when it is saved.
 */
export const CriteriaEditor = ({
  entityTypeId,
  value,
  error,
  editable,
  disabled,
  onChange
}: {
  entityTypeId: string;
  value: readonly QualityCriterion[];
  error?: unknown;
  editable: boolean;
  disabled: boolean;
  onChange: (criteria: QualityCriterion[]) => void;
}) => {
  const workspace = useWorkspaceId();
  const attributes = useQuery(attributesQuery(workspace));
  const channels = useQuery(channelsQuery(workspace));
  const roles = useQuery(assetRolesQuery(workspace));
  /** The criterion being changed, or null for a new one; undefined while the dialog is closed */
  const [editing, setEditing] = useState<QualityCriterion | null>();

  const names = {
    attribute: (id: string) => attributes.data?.find(a => a.id === id)?.label ?? id,
    role: (code: string) => roles.data?.find(r => r.code === code)?.label ?? code
  };
  const channelLabel = (code: string | null) =>
    code === null
      ? t('quality.everyChannel')
      : (channels.data?.find(channel => channel.code === code)?.label ?? code);
  const failure = error;

  return (
    <section aria-labelledby="quality-criteria" className={styles.card}>
      <div className={styles.cardHeader}>
        <h2 id="quality-criteria" className={styles.cardTitle}>
          {t('quality.qualityCriteria')}
        </h2>
        {editable && (
          <Button
            type="button"
            variant="outline"
            tone="neutral"
            size="sm"
            disabled={disabled}
            onClick={() => setEditing(null)}
          >
            <PlusIcon />
            {t('quality.addCriterion')}
          </Button>
        )}
      </div>
      <p className={styles.cardNote}>{t('quality.recordsOfThisTypeAre')}</p>
      {failure ? (
        <p role="alert" className={styles.cardNote}>
          {errorMessage(failure)}
        </p>
      ) : null}
      {value.length > 0 && (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('quality.criterion')}</TableHead>
              <TableHead>{t('common.channel')}</TableHead>
              <TableHead align="end">{t('quality.weight')}</TableHead>
              {editable && <TableHead align="end">{t('common.actions')}</TableHead>}
            </TableRow>
          </TableHeader>
          <TableBody>
            {value.map(criterion => {
              const description = describeCriterion(criterion, names);
              return (
                <TableRow key={criterion.id}>
                  <TableCell>{description}</TableCell>
                  <TableCell>{channelLabel(criterion.channel)}</TableCell>
                  <TableCell align="end">{criterion.weight}</TableCell>
                  {editable && (
                    <TableCell align="end">
                      <Menu>
                        <MenuTrigger
                          render={
                            <Button
                              variant="ghost"
                              tone="neutral"
                              size="sm"
                              disabled={disabled}
                              aria-label={t('common.actionsFor', { label: description })}
                            />
                          }
                        >
                          <MoreIcon />
                        </MenuTrigger>
                        <MenuContent align="end">
                          <MenuItem onClick={() => setEditing(criterion)}>
                            {t('common.edit')}
                          </MenuItem>
                          <MenuItem
                            tone="danger"
                            icon={<TrashIcon />}
                            onClick={() =>
                              onChange(value.filter(other => other.id !== criterion.id))
                            }
                          >
                            {t('common.delete')}
                          </MenuItem>
                        </MenuContent>
                      </Menu>
                    </TableCell>
                  )}
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      )}
      {editing !== undefined && (
        <CriterionDialog
          criterion={editing}
          onSubmit={input => {
            if (editing) {
              onChange(
                value.map(criterion =>
                  criterion.id === editing.id
                    ? { ...input, id: editing.id, entity_type_id: editing.entity_type_id }
                    : criterion
                )
              );
            } else {
              onChange([...value, newCriterion(entityTypeId, input)]);
            }
          }}
          onClose={() => setEditing(undefined)}
        />
      )}
    </section>
  );
};
