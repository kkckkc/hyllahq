import { Button } from '@hyllahq/components/Button';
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
import { SuggestInput } from '@hyllahq/components/SuggestInput';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@hyllahq/components/Table';
import type { LinkPart } from '@hyllahq/api-types/deliveryColumns';
import { useState } from 'react';
import overview from '../channels/ChannelOverview.module.css';
import type { DeliveryRuleRow } from '../channels/deliveryRules';
import {
  brokenColumns,
  type ColumnRow,
  type ColumnType,
  type ExportField,
  type FieldOrigin,
  LINK_TARGET_PARTS,
  moveColumn
} from '../channels/deliveryTemplateDraft';
import { format, t } from '../i18n/i18n';
import { MoveButtons, MoveStatus } from '../lib/MoveButtons';
import { useRowMoves } from '../lib/useRowMoves';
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

const LINK_PART_LABELS: Record<LinkPart, () => string> = {
  id: () => t('targets.linkId'),
  name: () => t('targets.linkName'),
  identifier: () => t('targets.linkIdentifier'),
  url: () => t('targets.linkUrl')
};

/** Stands for a link as a whole, which has no part. */
const WHOLE = 'whole';

/** What a column takes its values from: a field of the channel, or something else of the record. */
const SourceField = ({
  row,
  label,
  partLabel,
  fields,
  broken,
  linkParts,
  onChange
}: {
  row: ColumnRow;
  label: string;
  partLabel: string;
  /** Whether the file can hold a part of a link */
  linkParts: boolean;
  fields: ExportField[] | undefined;
  broken: boolean;
  onChange: (change: Partial<ColumnRow>) => void;
}) => {
  const field = fields?.find(({ key }) => key === row.field);
  const parts =
    linkParts && row.type === 'field' && field?.linksTo ? LINK_TARGET_PARTS[field.linksTo] : null;
  const partItems = [
    { value: WHOLE, label: t('targets.linkWhole') },
    ...(parts ?? []).map(part => ({ value: part as string, label: LINK_PART_LABELS[part]() }))
  ];
  const describedBy = `${row.id}-origin`;
  const channelFields = (fields ?? []).map(({ key, label: name }) => ({
    value: `${FIELD}${key}`,
    label: name
  }));
  // A field saved earlier that the channel no longer offers
  if (row.type === 'field' && row.field !== '' && field === undefined) {
    channelFields.push({ value: `${FIELD}${row.field}`, label: row.field });
  }
  const others = OTHERS.map(type => ({ value: type, label: OTHER_SOURCES[type]() }));
  return (
    <div className={styles.sourceCell}>
      <Select
        // Named, as the browser leaves out what has no name when it checks the form
        name={`${row.id}-source`}
        required
        items={[...channelFields, ...others]}
        value={row.type !== 'field' ? row.type : row.field === '' ? null : `${FIELD}${row.field}`}
        onValueChange={value => {
          if (value === null) return;
          onChange(
            value.startsWith(FIELD)
              ? { type: 'field', field: value.slice(FIELD.length), part: null }
              : { type: value as ColumnType, part: null }
          );
        }}
      >
        <SelectTrigger
          aria-label={label}
          aria-invalid={broken || undefined}
          aria-describedby={row.type === 'field' ? describedBy : undefined}
          title={field && originText(field.origin)}
          className={styles.source}
          placeholder={t('channels.deliveryChooseField')}
        />
        <SelectContent>
          {channelFields.length > 0 && (
            <SelectGroup>
              <SelectGroupLabel>{t('targets.channelFields')}</SelectGroupLabel>
              {channelFields.map(({ value, label: name }) => (
                <SelectItem key={value} value={value}>
                  {name}
                </SelectItem>
              ))}
            </SelectGroup>
          )}
          <SelectGroup>
            <SelectGroupLabel>{t('targets.otherValues')}</SelectGroupLabel>
            {others.map(({ value, label: name }) => (
              <SelectItem key={value} value={value}>
                {name}
              </SelectItem>
            ))}
          </SelectGroup>
        </SelectContent>
      </Select>
      {row.type === 'field' && (
        <span id={describedBy} className={broken ? styles.error : styles.visuallyHidden}>
          {broken
            ? t('channels.columnFieldGone', { field: row.field })
            : field && originText(field.origin)}
        </span>
      )}
      {parts !== null && (
        <Select
          name={`${row.id}-part`}
          items={partItems}
          value={row.part ?? WHOLE}
          onValueChange={value =>
            onChange({ part: value === null || value === WHOLE ? null : (value as LinkPart) })
          }
        >
          <SelectTrigger aria-label={partLabel} className={styles.source} />
          <SelectContent>
            {partItems.map(({ value, label: name }) => (
              <SelectItem key={value} value={value}>
                {name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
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

/** The columns or fields of a delivery's file, in order. */
export const ColumnsTable = ({
  rows,
  rules,
  fields,
  names,
  onChange
}: {
  rows: ColumnRow[];
  /** What the values are checked for */
  rules: readonly DeliveryRuleRow[];
  /** What the channel has to send; undefined until that is known */
  fields: ExportField[] | undefined;
  /** The names that the format has for its columns; null for any */
  names: readonly string[] | null;
  onChange: (rows: ColumnRow[]) => void;
}) => {
  const { container, status, moved } = useRowMoves(rows.map(({ id }) => id));
  /** The column whose handle is held, as the text in its fields can be selected otherwise */
  const [held, setHeld] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);

  const broken = fields ? brokenColumns(rows, fields) : [];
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
      <MoveStatus>{status}</MoveStatus>
      <div className={overview.flush}>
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
                      partLabel={t('targets.linkPartOf', { column: name })}
                      // Formats with names of their own take links as ids
                      linkParts={names === null}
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
    </>
  );
};
