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
import { useId, useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { t } from '../i18n/i18n';
import styles from './EntityTypesPage.module.css';
import type { IdentifierTypeRow } from './identifierTypesDraft';
import { IdentifierTypeDialog, identifierFormatLabel } from './IdentifierTypeDialog';
import { IdentifierUseDialog } from './IdentifierUseDialog';

/**
 * The external identifiers records of an entity type can have. Changes go to the draft of the entity
 * type and are written when it is saved.
 */
export const IdentifierTypesEditor = ({
  entityTypeId,
  value,
  error,
  editable,
  disabled,
  onChange
}: {
  entityTypeId: string;
  value: readonly IdentifierTypeRow[];
  error?: unknown;
  editable: boolean;
  disabled: boolean;
  onChange: (types: IdentifierTypeRow[]) => void;
}) => {
  const headingId = useId();
  /** The type being changed, or null for a new one; undefined while the dialog is closed */
  const [editing, setEditing] = useState<IdentifierTypeRow | null>();
  const [inspecting, setInspecting] = useState<IdentifierTypeRow | null>(null);
  const failure = error;

  return (
    <section aria-labelledby={headingId} className={styles.card}>
      <div className={styles.cardHeader}>
        <h2 id={headingId} className={styles.cardTitle}>
          {t('entities.identifierTypes')}
        </h2>
        {editable && (
          <Button
            variant="outline"
            tone="neutral"
            size="sm"
            disabled={disabled}
            onClick={() => setEditing(null)}
          >
            <PlusIcon />
            {t('entities.addIdentifierType')}
          </Button>
        )}
      </div>
      <p className={styles.cardNote}>{t('entities.identifierTypesHint')}</p>
      {failure ? (
        <p role="alert" className={styles.cardNote}>
          {errorMessage(failure)}
        </p>
      ) : null}
      {value.length > 0 && (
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
            {value.map(type => (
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
                    <button
                      type="button"
                      className={styles.linkButton}
                      aria-label={t('entities.showRecordsWithIdentifier', {
                        count: type.usage_count,
                        label: type.label
                      })}
                      onClick={() => setInspecting(type)}
                    >
                      {type.usage_count}
                    </button>
                  )}
                </TableCell>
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
                            aria-label={t('common.actionsFor', { label: type.label })}
                          />
                        }
                      >
                        <MoreIcon />
                      </MenuTrigger>
                      <MenuContent align="end">
                        <MenuItem onClick={() => setEditing(type)}>{t('common.edit')}</MenuItem>
                        <MenuItem
                          tone="danger"
                          icon={<TrashIcon />}
                          disabled={type.usage_count > 0}
                          onClick={() => onChange(value.filter(other => other.code !== type.code))}
                        >
                          {t('common.delete')}
                        </MenuItem>
                      </MenuContent>
                    </Menu>
                  </TableCell>
                )}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      {editing !== undefined && (
        <IdentifierTypeDialog
          identifierType={editing}
          takenCodes={value.map(type => type.code)}
          onSubmit={next =>
            onChange(
              editing
                ? value.map(type => (type.code === next.code ? { ...type, ...next } : type))
                : [...value, { ...next, usage_count: 0 }]
            )
          }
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
