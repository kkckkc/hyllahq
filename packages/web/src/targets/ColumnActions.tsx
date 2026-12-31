import { MAX_DELIVERY_COLUMNS } from '@hyllahq/api-types/deliveriesContract';
import { Button } from '@hyllahq/components/Button';
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from '@hyllahq/components/Menu';
import {
  columnRow,
  type ColumnRow,
  type ExportField,
  suggestedColumns,
  withAllFields
} from '../channels/deliveryTemplateDraft';
import { t } from '../i18n/i18n';

/** What adds columns to the file of a delivery. */
export const ColumnActions = ({
  rows,
  fields,
  names,
  onChange
}: {
  rows: ColumnRow[];
  /** What the channel has to send; undefined until that is known */
  fields: ExportField[] | undefined;
  /** The names that the format has for its columns; null for any */
  names: readonly string[] | null;
  onChange: (rows: ColumnRow[]) => void;
}) => {
  const suggested = fields ? suggestedColumns(rows, fields, names) : [];
  const isFull = rows.length >= MAX_DELIVERY_COLUMNS;
  return (
    <>
      <Menu>
        <MenuTrigger
          render={
            <Button variant="outline" tone="neutral" size="sm" disabled={!fields || isFull} />
          }
        >
          {t('targets.suggested', { count: suggested.length })}
        </MenuTrigger>
        <MenuContent align="end">
          {suggested.length === 0 && <MenuItem disabled>{t('targets.suggestedNone')}</MenuItem>}
          {suggested.map(({ key, name, label }) => (
            <MenuItem
              key={key}
              onClick={() => onChange([...rows, columnRow({ name, field: key })])}
            >
              <code>{name}</code> ← {label}
            </MenuItem>
          ))}
          {names === null && fields && (
            <>
              <MenuSeparator />
              <MenuItem onClick={() => onChange(withAllFields(rows, fields))}>
                {t('channels.deliveryAddAllFields')}
              </MenuItem>
            </>
          )}
        </MenuContent>
      </Menu>
      <Button
        variant="outline"
        tone="neutral"
        size="sm"
        disabled={isFull}
        onClick={() => onChange([...rows, columnRow()])}
      >
        {t('channels.deliveryAddColumn')}
      </Button>
    </>
  );
};
