import { MAX_DELIVERY_COLUMNS } from '@hyllahq/api-types/deliveriesContract';
import { Button } from '@hyllahq/components/Button';
import { CloseIcon } from '@hyllahq/components/icons';
import { Input } from '@hyllahq/components/Input';
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from '@hyllahq/components/Menu';
import { SuggestInput } from '@hyllahq/components/SuggestInput';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@hyllahq/components/Table';
import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import channelStyles from '../channels/ChannelsPage.module.css';
import type { DeliveryRuleRow } from '../channels/DeliveryRuleEditor';
import {
  brokenColumns,
  columnRow,
  type ColumnRow,
  type ColumnType,
  type ExportField,
  type FieldOrigin,
  moveColumn,
  suggestedColumns,
  withAllFields
} from '../channels/deliveryTemplateDraft';
import { format, t } from '../i18n/i18n';
import { MoveButtons, MoveStatus } from '../lib/MoveButtons';
import { useRowMoves } from '../lib/useRowMoves';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { ruleWords } from './ruleText';
import styles from './Targets.module.css';

const OTHER_SOURCES: Record<Exclude<ColumnType, 'field'>, () => string> = {
  entity_id: () => t('channels.deliverySourceEntityId'),
  level: () => t('channels.deliverySourceLevel'),
  category_id: () => t('channels.deliverySourceCategoryId'),
  category_path: () => t('channels.deliverySourceCategoryPath'),
  text: () => t('channels.deliverySourceText')
};
const OTHERS = Object.keys(OTHER_SOURCES) as Exclude<ColumnType, 'field'>[];

/** Sets a field apart from a source of another kind, among the choices of one list. */
const FIELD = 'field:';

const originText = (origin: FieldOrigin) =>
  origin.type === 'template'
    ? t('channels.columnFromTemplate', { template: origin.template })
    : origin.type === 'mapping'
      ? t('channels.columnFromMapping', { attribute: origin.attribute, field: origin.field })
      : t('channels.columnFromAttribute', { attribute: origin.attribute });

/** What a column takes its values from: a field of the channel, or something else of the record. */
const SourceField = ({
  row,
  label,
  fields,
  broken,
  onChange
}: {
  row: ColumnRow;
  label: string;
  fields: ExportField[] | undefined;
  broken: boolean;
  onChange: (change: Partial<ColumnRow>) => void;
}) => {
  const field = fields?.find(({ key }) => key === row.field);
  const describedBy = `${row.id}-origin`;
  return (
    <div className={styles.sourceCell}>
      <select
        required
        aria-label={label}
        aria-invalid={broken || undefined}
        aria-describedby={row.type === 'field' ? describedBy : undefined}
        title={field && originText(field.origin)}
        className={channelStyles.select}
        value={row.type === 'field' ? (row.field === '' ? '' : `${FIELD}${row.field}`) : row.type}
        onChange={({ target: { value } }) =>
          onChange(
            value === '' || value.startsWith(FIELD)
              ? { type: 'field', field: value.slice(FIELD.length) }
              : { type: value as ColumnType }
          )
        }
      >
        <option value="">{t('channels.deliveryChooseField')}</option>
        <optgroup label={t('targets.channelFields')}>
          {fields?.map(({ key, label: name }) => (
            <option key={key} value={`${FIELD}${key}`}>
              {name}
            </option>
          ))}
          {/* A field saved earlier that the channel no longer offers */}
          {row.type === 'field' && row.field !== '' && field === undefined && (
            <option value={`${FIELD}${row.field}`}>{row.field}</option>
          )}
        </optgroup>
        <optgroup label={t('targets.otherValues')}>
          {OTHERS.map(type => (
            <option key={type} value={type}>
              {OTHER_SOURCES[type]()}
            </option>
          ))}
        </optgroup>
      </select>
      {row.type === 'field' && (
        <span id={describedBy} className={broken ? styles.error : styles.visuallyHidden}>
          {broken
            ? t('channels.columnFieldGone', { field: row.field })
            : field && originText(field.origin)}
        </span>
      )}
      {row.type === 'text' && (
        <Input
          aria-label={t('channels.deliverySourceText')}
          placeholder={t('channels.deliverySourceText')}
          maxLength={500}
          value={row.value}
          onChange={event => onChange({ value: event.target.value })}
        />
      )}
    </div>
  );
};

/** The columns or fields of a delivery's file, in order; null for the whole export. */
export const ColumnsTable = ({
  channel,
  rows,
  rules,
  fields,
  names,
  onChange
}: {
  channel: string;
  rows: ColumnRow[] | null;
  /** What the values are checked for */
  rules: readonly DeliveryRuleRow[];
  /** What the channel has to send; undefined until that is known */
  fields: ExportField[] | undefined;
  /** The names that the format has for its columns; null for any */
  names: readonly string[] | null;
  onChange: (rows: ColumnRow[] | null) => void;
}) => {
  const workspace = useWorkspaceId();
  const { container, status, moved } = useRowMoves((rows ?? []).map(({ id }) => id));
  /** The column whose handle is held, as the text in its fields can be selected otherwise */
  const [held, setHeld] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);

  const chosen = (
    <label className={channelStyles.inline}>
      <input
        type="checkbox"
        checked={rows !== null}
        onChange={event =>
          onChange(event.target.checked ? [columnRow({ name: 'id', type: 'entity_id' })] : null)
        }
      />
      {t('channels.deliveryCustomLayout')}
    </label>
  );
  if (rows === null) {
    return (
      <>
        {chosen}
        <p className={styles.muted}>{t('targets.wholeExport')}</p>
      </>
    );
  }

  const broken = fields ? brokenColumns(rows, fields) : [];
  const suggested = fields ? suggestedColumns(rows, fields, names) : [];
  const isFull = rows.length >= MAX_DELIVERY_COLUMNS;
  const indexOf = (id: string) => rows.findIndex(row => row.id === id);
  const change = (id: string, patch: Partial<ColumnRow>) =>
    onChange(rows.map(row => (row.id === id ? { ...row, ...patch } : row)));
  const nameOf = (row: ColumnRow, index: number) =>
    row.name === '' ? format().number(index + 1) : row.name;
  const endDrag = () => {
    setHeld(null);
    setOver(null);
  };

  return (
    <>
      <div className={styles.columnHead}>
        {chosen}
        <span className={styles.muted}>{t('targets.columnCount', { count: rows.length })}</span>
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
      </div>
      <div className={styles.scroll}>
        <Table className={styles.columnTable}>
          <TableHeader>
            <TableRow>
              <TableHead>
                <span className={styles.visuallyHidden}>{t('targets.order')}</span>
              </TableHead>
              <TableHead>{t('targets.columnInFile')}</TableHead>
              <TableHead>{t('targets.fromField')}</TableHead>
              <TableHead>{t('targets.rule')}</TableHead>
              <TableHead>
                <span className={styles.visuallyHidden}>{t('common.moreActions')}</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody ref={container}>
            {rows.map((row, index) => {
              const name = nameOf(row, index);
              const isBroken = broken.includes(row);
              const move = (to: number) => onChange(moveColumn(rows, row.id, to));
              return (
                <TableRow
                  key={row.id}
                  className={styles.column}
                  data-move-id={row.id}
                  data-broken={isBroken || undefined}
                  data-dragged={held === row.id || undefined}
                  data-drop={
                    held === null || over !== row.id || held === row.id
                      ? undefined
                      : indexOf(held) < index
                        ? 'after'
                        : 'before'
                  }
                  draggable={held === row.id || undefined}
                  onDragStart={event => {
                    event.dataTransfer.effectAllowed = 'move';
                    event.dataTransfer.setData('text/plain', name);
                  }}
                  onDragOver={event => {
                    if (held === null) return;
                    event.preventDefault();
                    if (over !== row.id) setOver(row.id);
                  }}
                  onDrop={event => {
                    if (held === null) return;
                    event.preventDefault();
                    onChange(moveColumn(rows, held, index));
                    endDrag();
                  }}
                  onDragEnd={endDrag}
                >
                  <TableCell>
                    {/* The buttons at the end of the row do the same */}
                    <span
                      aria-hidden="true"
                      className={styles.handle}
                      onPointerDown={() => setHeld(row.id)}
                      onPointerUp={endDrag}
                    >
                      ⋮⋮
                    </span>
                  </TableCell>
                  <TableCell>
                    {names === null ? (
                      <Input
                        required
                        aria-label={t('targets.nameOfColumn', { number: index + 1 })}
                        maxLength={100}
                        value={row.name}
                        onChange={event => change(row.id, { name: event.target.value })}
                      />
                    ) : (
                      <SuggestInput
                        required
                        aria-label={t('targets.nameOfColumn', { number: index + 1 })}
                        maxLength={100}
                        suggestions={names.map(value => ({ value }))}
                        value={row.name}
                        onValueChange={value => change(row.id, { name: value })}
                      />
                    )}
                  </TableCell>
                  <TableCell>
                    <SourceField
                      row={row}
                      label={t('targets.fieldOfColumn', { column: name })}
                      fields={fields}
                      broken={isBroken}
                      onChange={patch => change(row.id, patch)}
                    />
                  </TableCell>
                  <TableCell>
                    <span className={styles.muted}>
                      {(row.type === 'field' && ruleWords(rules, row.field)) || t('targets.asIs')}
                    </span>
                  </TableCell>
                  <TableCell>
                    <span className={styles.rowButtons}>
                      <MoveButtons
                        upLabel={t('targets.moveColumnUp', { column: name })}
                        downLabel={t('targets.moveColumnDown', { column: name })}
                        first={index === 0}
                        last={index === rows.length - 1}
                        onMove={direction => {
                          const to = index + (direction === 'up' ? -1 : 1);
                          moved(
                            row.id,
                            direction,
                            t('targets.columnMoved', {
                              column: name,
                              position: to + 1,
                              total: rows.length
                            })
                          );
                          move(to);
                        }}
                      />
                      <Button
                        variant="ghost"
                        tone="neutral"
                        size="sm"
                        aria-label={t('targets.removeColumn', { column: name })}
                        disabled={rows.length === 1}
                        onClick={() => onChange(rows.filter(other => other.id !== row.id))}
                      >
                        <CloseIcon />
                      </Button>
                    </span>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>
      <MoveStatus>{status}</MoveStatus>
      <p className={styles.muted}>
        {t('channels.deliveryLayoutHint')} {t('channels.columnsFromChannel')}{' '}
        <Link
          to="/$workspace/channels/$channel"
          params={{ workspace, channel }}
          search={{ tab: 'products' }}
          className={channelStyles.textLink}
        >
          {t('channels.openFields')}
        </Link>
      </p>
    </>
  );
};
