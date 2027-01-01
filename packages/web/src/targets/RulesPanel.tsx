import { deliveryValueTypes } from '@hyllahq/api-types/deliveriesContract';
import { Button } from '@hyllahq/components/Button';
import { Checkbox } from '@hyllahq/components/Checkbox';
import { CloseIcon } from '@hyllahq/components/icons';
import { Input } from '@hyllahq/components/Input';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectGroupLabel,
  SelectItem,
  SelectTrigger
} from '@hyllahq/components/Select';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@hyllahq/components/Table';
import { useState } from 'react';
import { ChannelBlock } from '../channels/ChannelBlock';
import overview from '../channels/ChannelOverview.module.css';
import { ChoiceSelect } from '../channels/ChoiceSelect';
import {
  type DeliveryRuleRow,
  deliveryRuleRow,
  deliveryTypeLabel
} from '../channels/deliveryRules';
import type { ColumnRow, ExportField } from '../channels/deliveryTemplateDraft';
import { format, t } from '../i18n/i18n';
import { AllowedValuesDialog } from './AllowedValuesDialog';
import styles from './Targets.module.css';

const MAX_RULES = 100;

/** Sets a column apart from a field of the channel, among the choices of one list. */
const COLUMN = 'column:';
const FIELD = 'field:';

/** The field of the channel, or the column with a template, that a rule is about. */
const RuleField = ({
  row: { id, field, column },
  label,
  fields,
  columns,
  onChange
}: {
  row: DeliveryRuleRow;
  label: string;
  fields: ExportField[] | undefined;
  columns: readonly ColumnRow[];
  onChange: (about: Pick<DeliveryRuleRow, 'field' | 'column'>) => void;
}) => {
  const ofChannel = (fields ?? []).map(({ key, label: name }) => ({
    value: `${FIELD}${key}`,
    label: name
  }));
  const ofFile = columns.map(({ id: key, name }) => ({ value: `${COLUMN}${key}`, label: name }));
  // A field saved earlier that the channel no longer offers
  const isGone =
    column === null && field !== '' && !ofChannel.some(({ value }) => value === `${FIELD}${field}`);
  if (isGone) ofChannel.push({ value: `${FIELD}${field}`, label: field });
  const isBroken = isGone && fields !== undefined;
  const describedBy = `${id}-gone`;
  const groups = [
    { label: t('targets.channelFields'), items: ofChannel },
    { label: t('targets.templatedColumns'), items: ofFile }
  ].filter(({ items }) => items.length > 0);
  return (
    <div className={styles.sourceCell}>
      <Select
        // Named, as the browser leaves out what has no name when it checks the form
        name={`${id}-field`}
        required
        items={[...ofChannel, ...ofFile]}
        value={column === null ? (field === '' ? null : `${FIELD}${field}`) : `${COLUMN}${column}`}
        onValueChange={value => {
          if (value === null) return;
          onChange(
            value.startsWith(COLUMN)
              ? { field: '', column: value.slice(COLUMN.length) }
              : { field: value.slice(FIELD.length), column: null }
          );
        }}
      >
        <SelectTrigger
          aria-label={label}
          aria-invalid={isBroken || undefined}
          aria-describedby={isBroken ? describedBy : undefined}
          className={styles.ruleField}
          placeholder={t('channels.deliveryChooseField')}
        />
        <SelectContent>
          {groups.map(({ label: group, items }) => (
            <SelectGroup key={group}>
              <SelectGroupLabel>{group}</SelectGroupLabel>
              {items.map(({ value, label: name }) => (
                <SelectItem key={value} value={value}>
                  {name}
                </SelectItem>
              ))}
            </SelectGroup>
          ))}
        </SelectContent>
      </Select>
      {isBroken && (
        <span id={describedBy} className={styles.error}>
          {t('targets.ruleFieldGone', { field })}
        </span>
      )}
    </div>
  );
};

/** What the values of a delivery are checked for, a rule per row. */
export const RulesPanel = ({
  rows,
  fields,
  columns,
  onChange
}: {
  rows: DeliveryRuleRow[];
  /** What the channel has to send; undefined until that is known */
  fields: ExportField[] | undefined;
  /** The columns of the file, of which those with a template can have a rule of their own */
  columns: readonly ColumnRow[];
  onChange: (rows: DeliveryRuleRow[]) => void;
}) => {
  const [open, setOpen] = useState<string | null>(null);
  const change = (id: string, patch: Partial<DeliveryRuleRow>) =>
    onChange(rows.map(row => (row.id === id ? { ...row, ...patch } : row)));
  const templated = columns.filter(({ type, name }) => type === 'template' && name !== '');
  const nameOf = (row: DeliveryRuleRow) => {
    const name =
      row.column === null
        ? (fields?.find(({ key }) => key === row.field)?.label ?? row.field)
        : (columns.find(({ id }) => id === row.column)?.name ?? '');
    return name === '' ? format().number(rows.indexOf(row) + 1) : name;
  };
  const opened = rows.find(({ id }) => id === open);
  return (
    <ChannelBlock
      title={t('channels.deliveryValidation')}
      actions={
        <Button
          variant="outline"
          tone="neutral"
          size="sm"
          disabled={rows.length >= MAX_RULES}
          onClick={() => onChange([...rows, deliveryRuleRow()])}
        >
          {t('channels.deliveryAddRule')}
        </Button>
      }
    >
      {opened && (
        <AllowedValuesDialog
          rule={nameOf(opened)}
          values={opened.values}
          onSave={values => {
            change(opened.id, { values });
            setOpen(null);
          }}
          onClose={() => setOpen(null)}
        />
      )}
      {rows.length === 0 ? (
        <p className={styles.muted}>{t('channels.deliveryValidationHint')}</p>
      ) : (
        <div className={overview.flush}>
          <Table className={styles.columnTable}>
            <TableHeader>
              <TableRow>
                <TableHead>{t('channels.deliveryExportedField')}</TableHead>
                <TableHead>{t('common.required')}</TableHead>
                <TableHead>{t('channels.deliveryValueType')}</TableHead>
                <TableHead>{t('targets.maxLength')}</TableHead>
                <TableHead>{t('targets.allowedValues')}</TableHead>
                <TableHead>
                  <span className={styles.visuallyHidden}>{t('common.moreActions')}</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row, index) => {
                const labelOf = (control: string) =>
                  t('targets.ruleControl', { control, rule: nameOf(row) });
                // Only a text has a length and values to choose from
                const isText = row.type === 'string';
                const onlyText = isText ? undefined : t('targets.onlyForText');
                const allowed = isText ? row.values.map(({ value }) => value).join(', ') : '';
                return (
                  <TableRow key={row.id}>
                    <TableCell>
                      <RuleField
                        row={row}
                        label={t('targets.fieldOfRule', { number: index + 1 })}
                        fields={fields}
                        columns={templated}
                        onChange={about => change(row.id, about)}
                      />
                    </TableCell>
                    <TableCell>
                      <Checkbox
                        aria-label={labelOf(t('common.required'))}
                        checked={row.required}
                        onCheckedChange={required => change(row.id, { required })}
                      />
                    </TableCell>
                    <TableCell>
                      <ChoiceSelect
                        label={labelOf(t('channels.deliveryValueType'))}
                        className={styles.ruleType}
                        value={row.type ?? ''}
                        items={[
                          { value: '', label: t('channels.deliveryAnyType') },
                          ...deliveryValueTypes.map(type => ({
                            value: type,
                            label: deliveryTypeLabel(type)
                          }))
                        ]}
                        onChange={next =>
                          change(row.id, { type: deliveryValueTypes.find(type => type === next) })
                        }
                      />
                    </TableCell>
                    <TableCell title={onlyText}>
                      <Input
                        type="number"
                        min={1}
                        className={styles.ruleLength}
                        aria-label={labelOf(t('targets.maxLength'))}
                        disabled={!isText}
                        value={isText ? row.maximum : ''}
                        onChange={event => change(row.id, { maximum: event.target.value })}
                      />
                    </TableCell>
                    <TableCell title={onlyText ?? (allowed || undefined)}>
                      <Button
                        variant="outline"
                        tone="neutral"
                        size="sm"
                        className={styles.ruleValues}
                        aria-label={labelOf(t('targets.allowedValues'))}
                        disabled={!isText}
                        onClick={() => setOpen(row.id)}
                      >
                        <span className={styles.ruleValuesText}>
                          {allowed === '' ? t('targets.anyValue') : allowed}
                        </span>
                      </Button>
                    </TableCell>
                    <TableCell align="end">
                      <Button
                        variant="ghost"
                        tone="neutral"
                        size="sm"
                        aria-label={labelOf(t('channels.deliveryRemoveRule'))}
                        onClick={() => onChange(rows.filter(({ id }) => id !== row.id))}
                      >
                        <CloseIcon />
                      </Button>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}
    </ChannelBlock>
  );
};
