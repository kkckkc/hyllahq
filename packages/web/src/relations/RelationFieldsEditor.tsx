import type { RelationField } from '@hyllahq/api-types/relationsContract';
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
import cardStyles from '../entities/EntityTypesPage.module.css';
import { format, t } from '../i18n/i18n';
import { RelationFieldDialog } from './RelationFieldDialog';
import { kindLabel } from './relationTypeDraft';

/**
 * The attributes that each relation of a type carries. Changes go to the draft of the relation type
 * and are written when it is saved.
 */
export const RelationFieldsEditor = ({
  value,
  disabled,
  onChange
}: {
  value: readonly RelationField[];
  disabled: boolean;
  onChange: (fields: RelationField[]) => void;
}) => {
  const headingId = useId();
  /** The attribute being changed, or null for a new one; undefined while the dialog is closed */
  const [editing, setEditing] = useState<RelationField | null>();

  return (
    <section aria-labelledby={headingId} className={cardStyles.card}>
      <div className={cardStyles.cardHeader}>
        <h2 id={headingId} className={cardStyles.cardTitle}>
          {t('common.attributes')}
        </h2>
        <Button
          type="button"
          variant="outline"
          tone="neutral"
          size="sm"
          disabled={disabled}
          onClick={() => setEditing(null)}
        >
          <PlusIcon />
          {t('relations.addAttribute')}
        </Button>
      </div>
      <p className={cardStyles.cardNote}>{t('relations.whatEachRelationHolds')}</p>
      {value.length > 0 && (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('common.name')}</TableHead>
              <TableHead>{t('common.code')}</TableHead>
              <TableHead>{t('common.type')}</TableHead>
              <TableHead>{t('common.minimum2')}</TableHead>
              <TableHead>{t('common.required')}</TableHead>
              <TableHead align="end">{t('common.actions')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {value.map(field => (
              <TableRow key={field.key}>
                <TableCell>{field.label}</TableCell>
                <TableCell>
                  <code>{field.key}</code>
                </TableCell>
                <TableCell>{kindLabel(field.kind)}</TableCell>
                <TableCell>{field.min === undefined ? '—' : format().number(field.min)}</TableCell>
                <TableCell>{field.required ? t('common.yes') : t('common.no')}</TableCell>
                <TableCell align="end">
                  <Menu>
                    <MenuTrigger
                      render={
                        <Button
                          type="button"
                          variant="ghost"
                          tone="neutral"
                          size="sm"
                          disabled={disabled}
                          aria-label={t('common.actionsFor', { label: field.label })}
                        />
                      }
                    >
                      <MoreIcon />
                    </MenuTrigger>
                    <MenuContent align="end">
                      <MenuItem onClick={() => setEditing(field)}>{t('common.edit')}</MenuItem>
                      <MenuItem
                        tone="danger"
                        icon={<TrashIcon />}
                        onClick={() => onChange(value.filter(other => other.key !== field.key))}
                      >
                        {t('common.delete')}
                      </MenuItem>
                    </MenuContent>
                  </Menu>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      {editing !== undefined && (
        <RelationFieldDialog
          field={editing}
          takenKeys={value.map(field => field.key).filter(key => key !== editing?.key)}
          onSubmit={next =>
            onChange(
              editing
                ? value.map(field => (field.key === next.key ? next : field))
                : [...value, next]
            )
          }
          onClose={() => setEditing(undefined)}
        />
      )}
    </section>
  );
};
