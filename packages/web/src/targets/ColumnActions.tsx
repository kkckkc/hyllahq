import { type DeliveryFormat, MAX_DELIVERY_COLUMNS } from '@hyllahq/api-types/deliveriesContract';
import { hasSetAttributes } from '@hyllahq/api-types/formatAttributes';
import { Button } from '@hyllahq/components/Button';
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from '@hyllahq/components/Menu';
import {
  columnRow,
  type ColumnRow,
  type ExportField,
  withAllFields
} from '../channels/deliveryTemplateDraft';
import { t } from '../i18n/i18n';
import { suggestedFields, withField } from './formatLayout';

/** What adds columns to the file of a delivery. */
export const ColumnActions = ({
  rows,
  fields,
  format,
  onChange
}: {
  rows: readonly ColumnRow[];
  /** What the channel has to send; undefined until that is known */
  fields: ExportField[] | undefined;
  format: DeliveryFormat;
  onChange: (rows: ColumnRow[]) => void;
}) => {
  const suggested = fields ? suggestedFields(format, rows, fields) : [];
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
          {suggested.map(field => (
            <MenuItem key={field.key} onClick={() => onChange(withField(rows, field))}>
              <code>{field.name}</code> ← {field.label}
            </MenuItem>
          ))}
          {!hasSetAttributes(format) && fields && (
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
