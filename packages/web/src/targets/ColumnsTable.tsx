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
import type { Channel } from '@hyllahq/api-types/channelsContract';
import type { Rendition } from '@hyllahq/api-types/assetDeliveryContract';
import type { LinkPart } from '@hyllahq/api-types/deliveryColumns';
import { attributeNamesOf } from '@hyllahq/api-types/formatAttributes';
import { useState } from 'react';
import overview from '../channels/ChannelOverview.module.css';
import { type DeliveryRuleRow, rulesOfColumn } from '../channels/deliveryRules';
import {
  type ColumnRow,
  type ColumnType,
  type ExportField,
  type FieldOrigin,
  goneFields,
  LINK_TARGET_PARTS,
  moveColumn,
  shownTemplate,
  templateOf
} from '../channels/deliveryTemplateDraft';
import { format, t } from '../i18n/i18n';
import { Pill } from '../lib/Pill';
import { MoveButtons, MoveStatus } from '../lib/MoveButtons';
import { useRowMoves } from '../lib/useRowMoves';
import { AssetSourceFields } from './AssetSourceFields';
import { automaticText, optionsText, whenText } from './attributeText';
import { ColumnTemplateDialog } from './ColumnTemplateDialog';
import { fixedAttribute, groupOf, type Layout, missingIn, sourceOf } from './formatLayout';
import { ruleWords } from './ruleText';
import styles from './Targets.module.css';

/** The sources that anything can take; the others go with the attributes of a format. */
type OtherType = Exclude<ColumnType, 'field' | 'automatic' | 'none'>;

const OTHER_SOURCES: Record<OtherType, () => string> = {
  entity_id: () => t('channels.deliverySourceEntityId'),
  level: () => t('channels.deliverySourceLevel'),
  category_id: () => t('channels.deliverySourceCategoryId'),
  category_path: () => t('channels.deliverySourceCategoryPath'),
  text: () => t('channels.deliverySourceText'),
  template: () => t('channels.template'),
  assets: () => t('targets.assetsOfRecord')
};
const OTHERS = Object.keys(OTHER_SOURCES) as OtherType[];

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
  column,
  fields,
  gone,
  layout,
  required,
  linkParts,
  renditions,
  onChange,
  onEditTemplate
}: {
  row: ColumnRow;
  /** What the column is called, or its number */
  column: string;
  /** Whether the file can hold a part of a link */
  linkParts: boolean;
  /** Those of the channel */
  renditions: readonly Pick<Rendition, 'code'>[];
  fields: ExportField[] | undefined;
  /** The fields it reads and that the channel no longer has */
  gone: readonly string[];
  /** The attributes of a format with names of its own */
  layout: Layout | null;
  /** Whether every product lacks something without it */
  required: boolean;
  onChange: (change: Partial<ColumnRow>) => void;
  onEditTemplate: () => void;
}) => {
  const broken = gone.length > 0;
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
  const isFixed = layout !== null && fixedAttribute(layout.format, row.name) !== null;
  const byItself =
    layout !== null && (isFixed || row.type === 'automatic')
      ? sourceOf(layout, { ...row, type: 'automatic' })
      : null;
  const now = layout && sourceOf(layout, row);
  // Known only once it is known what the channel fills in
  const isMissing = now?.type === 'missing' && layout?.fills !== undefined;
  // The channel's category is sent instead of what is chosen
  const isOverruled =
    now?.type === 'fill' && row.type !== 'automatic' && row.type !== 'none' && !broken;
  const automatic = byItself && automaticText(byItself);
  const others = [
    ...(byItself === null
      ? []
      : [
          {
            value: 'automatic',
            label:
              automatic === null
                ? t('targets.automaticNothing')
                : t('targets.automaticFrom', { source: automatic })
          }
        ]),
    // Formats with names of their own have no lists of assets
    ...OTHERS.filter(type => layout === null || type !== 'assets').map(type => ({
      value: type as string,
      label: OTHER_SOURCES[type]()
    }))
  ];
  const origin = field ?? (now?.type === 'field' ? now.field : undefined);
  return (
    <div className={styles.sourceCell}>
      <Select
        // Named, as the browser leaves out what has no name when it checks the form
        name={`${row.id}-source`}
        // The attributes that are always shown can wait for one
        required={!isFixed}
        items={[...channelFields, ...others]}
        value={
          row.type === 'none' || (row.type === 'field' && row.field === '')
            ? null
            : row.type === 'field'
              ? `${FIELD}${row.field}`
              : row.type
        }
        onValueChange={value => {
          if (value === null) return;
          // It is a template once there is a text
          if (value === 'template') return onEditTemplate();
          onChange(
            value.startsWith(FIELD)
              ? { type: 'field', field: value.slice(FIELD.length), part: null }
              : { type: value as ColumnType, part: null }
          );
        }}
      >
        <SelectTrigger
          aria-label={t('targets.fieldOfColumn', { column })}
          aria-invalid={broken || undefined}
          aria-describedby={describedBy}
          title={origin && originText(origin.origin)}
          className={styles.source}
          placeholder={
            now === null
              ? t('channels.deliveryChooseField')
              : (automaticText(now) ?? t('targets.chooseSource'))
          }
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
      <span
        id={describedBy}
        className={
          broken ? styles.error : required || isOverruled ? styles.muted : styles.visuallyHidden
        }
      >
        {broken
          ? row.type === 'template'
            ? t('targets.templateFieldGone', { fields: format().list(gone) })
            : t('channels.columnFieldGone', { field: row.field })
          : isMissing
            ? t('targets.noSource')
            : isOverruled
              ? t('targets.categoryFirst')
              : origin && originText(origin.origin)}
      </span>
      {parts !== null && (
        <Select
          name={`${row.id}-part`}
          items={partItems}
          value={row.part ?? WHOLE}
          onValueChange={value =>
            onChange({ part: value === null || value === WHOLE ? null : (value as LinkPart) })
          }
        >
          <SelectTrigger
            aria-label={t('targets.linkPartOf', { column })}
            className={styles.source}
          />
          <SelectContent>
            {partItems.map(({ value, label: name }) => (
              <SelectItem key={value} value={value}>
                {name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
      {row.type === 'template' && (
        <span className={styles.template}>
          <code>{shownTemplate(row.template, fields ?? [])}</code>
          <Button
            variant="outline"
            tone="neutral"
            size="sm"
            aria-label={t('targets.editTemplateOf', { column })}
            disabled={fields === undefined}
            onClick={onEditTemplate}
          >
            {t('common.edit')}
          </Button>
        </span>
      )}
      {row.type === 'assets' && (
        <AssetSourceFields
          id={row.id}
          column={row.name}
          choice={row.assets}
          renditions={renditions}
          onChange={assets => onChange({ assets })}
        />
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
  layout,
  channel,
  locale,
  renditions,
  onChange
}: {
  rows: readonly ColumnRow[];
  /** What the values are checked for */
  rules: readonly DeliveryRuleRow[];
  /** What the channel has to send; undefined until that is known */
  fields: ExportField[] | undefined;
  /** The attributes of a format with names of its own; null for one that takes any */
  layout: Layout | null;
  channel: Channel;
  /** The language the target is sent in */
  locale: string;
  /** Those the channel has of its images, in order */
  renditions: readonly Pick<Rendition, 'code'>[];
  onChange: (rows: ColumnRow[]) => void;
}) => {
  const { container, status, moved } = useRowMoves(rows.map(({ id }) => id));
  /** The column whose handle is held, as the text in its fields can be selected otherwise */
  const [held, setHeld] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  /** The column whose template is open */
  const [edited, setEdited] = useState<string | null>(null);

  const names =
    layout &&
    (attributeNamesOf(layout.format) ?? []).filter(
      name => fixedAttribute(layout.format, name) === null
    );
  const missing = (layout && missingIn(layout)) ?? [];
  /** Rows are only moved among those of the same kind */
  const isBeside = (row: ColumnRow, other: ColumnRow | undefined) =>
    other !== undefined &&
    (layout === null || groupOf(layout.format, row.name) === groupOf(layout.format, other.name));
  const indexOf = (id: string) => rows.findIndex(row => row.id === id);
  const change = (id: string, patch: Partial<ColumnRow>) =>
    onChange(rows.map(row => (row.id === id ? { ...row, ...patch } : row)));
  const nameOf = (row: ColumnRow, index: number) =>
    row.name === '' ? format().number(index + 1) : row.name;
  const editedRow = rows.find(({ id }) => id === edited);
  const endDrag = () => {
    setHeld(null);
    setOver(null);
  };

  return (
    <>
      <MoveStatus>{status}</MoveStatus>
      {editedRow && fields && (
        <ColumnTemplateDialog
          column={nameOf(editedRow, rows.indexOf(editedRow))}
          row={editedRow}
          channel={channel}
          locale={locale}
          fields={fields}
          onSave={template => {
            change(editedRow.id, { type: 'template', part: null, ...template });
            setEdited(null);
          }}
          onClose={() => setEdited(null)}
        />
      )}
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
              const gone = fields ? goneFields(row, fields) : [];
              const fixed = layout && fixedAttribute(layout.format, row.name);
              const takes = held !== null && isBeside(row, rows[indexOf(held)]);
              const move = (to: number) => onChange(moveColumn(rows, row.id, to));
              return (
                <TableRow
                  key={row.id}
                  className={styles.column}
                  data-move-id={row.id}
                  data-broken={gone.length > 0 || undefined}
                  data-missing={missing.includes(row.name) || undefined}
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
                    if (!takes) return;
                    event.preventDefault();
                    if (over !== row.id) setOver(row.id);
                  }}
                  onDrop={event => {
                    if (held === null || !takes) return;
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
                    {fixed ? (
                      <span className={styles.attribute}>
                        <code>{row.name}</code>
                        {fixed.group === 'required' && (
                          <Pill tone={missing.includes(row.name) ? 'warn' : undefined}>
                            {t('targets.required')}
                          </Pill>
                        )}
                        {fixed.options && (
                          <span className={styles.muted}>
                            {t('targets.eitherRequired', { options: optionsText(fixed.options) })}
                          </span>
                        )}
                        {fixed.when && <span className={styles.muted}>{whenText(fixed.when)}</span>}
                      </span>
                    ) : names === null ? (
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
                      column={name}
                      // Formats with names of their own take links as ids
                      linkParts={layout === null}
                      layout={layout}
                      renditions={renditions}
                      required={missing.includes(row.name)}
                      fields={fields}
                      gone={gone}
                      onChange={patch => change(row.id, patch)}
                      onEditTemplate={() => setEdited(row.id)}
                    />
                  </TableCell>
                  <TableCell>
                    <span className={styles.muted}>
                      {ruleWords(rulesOfColumn(rules, row)) ?? (
                        <span className={styles.asIs}>{t('targets.asIs')}</span>
                      )}
                    </span>
                  </TableCell>
                  <TableCell>
                    <span className={styles.rowButtons}>
                      <MoveButtons
                        upLabel={t('targets.moveColumnUp', { column: name })}
                        downLabel={t('targets.moveColumnDown', { column: name })}
                        first={!isBeside(row, rows[index - 1])}
                        last={!isBeside(row, rows[index + 1])}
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
                      {!fixed && (
                        <Button
                          variant="ghost"
                          tone="neutral"
                          size="sm"
                          aria-label={t('targets.removeColumn', { column: name })}
                          // A layout holds something
                          disabled={templateOf(rows.filter(other => other !== row)).length === 0}
                          onClick={() => onChange(rows.filter(other => other !== row))}
                        >
                          <CloseIcon />
                        </Button>
                      )}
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
