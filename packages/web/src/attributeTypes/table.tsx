import { fromDecimalText, toDecimalText } from '../i18n/decimalText';
import { t } from '../i18n/i18n';
import { type Attribute, tableColumnKinds } from '@hyllahq/api-types/attributesContract';
import { Button } from '@hyllahq/components/Button';
import { Input } from '@hyllahq/components/Input';
import { NumberField } from '@hyllahq/components/NumberField';
import { Select, SelectContent, SelectItem, SelectTrigger } from '@hyllahq/components/Select';
import { Switch } from '@hyllahq/components/Switch';
import type { ColumnDraft } from '../attributes/attributeDraft';
import recordStyles from '../catalog/EntityDetailPage.module.css';
import columnStyles from './ColumnsEditor.module.css';
import { isEmptyDraft, isRecord, numeric, severityOf, str } from './drafts';
import { defineWidget, type InputProps, type SettingsProps } from './widget';

type Config = Extract<Attribute, { type: 'table' }>['config'];

const emptyColumnDraft = (): ColumnDraft => ({
  code: '',
  label: '',
  kind: 'text',
  required: false,
  unit: '',
  min: null,
  max: null,
  maxLength: null,
  pattern: '',
  options: '',
  saved: false
});

/** Parses "small=Small, large" into options; a code without a label is its own label. */
const parseColumnOptions = (text: string) =>
  text
    .split(',')
    .map(part => part.trim())
    .filter(Boolean)
    .map(part => {
      const [code = '', ...label] = part.split('=');
      return {
        code: code.trim(),
        label: label.join('=').trim() || code.trim(),
        retired: false
      };
    });

const tableCell = (kind: string, value: unknown): string | boolean => {
  if (typeof value === 'boolean') return value;
  return kind === 'decimal' ? toDecimalText(str(value)) : str(value);
};

const tableCellValue = (kind: string, cell: string | boolean | undefined): unknown => {
  if (kind === 'boolean') return cell === true;
  const text = typeof cell === 'string' ? cell : '';
  if (kind === 'integer') return text.trim() === '' ? undefined : numeric(text);
  if (text.trim() === '') return undefined;
  return kind === 'decimal' ? fromDecimalText(text) : text;
};

const ValueField = ({ attribute, draft, disabled, onChange }: InputProps) => {
  if (draft.kind !== 'table' || attribute.type !== 'table') return null;
  const label = attribute.label;
  const { columns } = attribute.config;
  const update = (index: number, code: string, cell: string | boolean) =>
    onChange({
      kind: 'table',
      rows: draft.rows.map((row, at) => (at === index ? { ...row, [code]: cell } : row))
    });
  return (
    <div className={recordStyles.rows}>
      {draft.rows.map((row, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: rows have no identity of their own
        <div key={index} className={recordStyles.inline}>
          {columns.map(column => {
            const cell = row[column.code];
            const columnLabel = `${label} ${column.label}`;
            if (column.kind === 'boolean') {
              return (
                <Switch
                  key={column.code}
                  aria-label={columnLabel}
                  disabled={disabled}
                  checked={cell === true}
                  onCheckedChange={checked => update(index, column.code, checked)}
                />
              );
            }
            if (column.kind === 'select') {
              return (
                <Select
                  key={column.code}
                  value={typeof cell === 'string' && cell !== '' ? cell : null}
                  disabled={disabled}
                  onValueChange={option => update(index, column.code, String(option))}
                >
                  <SelectTrigger aria-label={columnLabel} placeholder={column.label} />
                  <SelectContent>
                    {(column.options ?? []).map(option => (
                      <SelectItem key={option.code} value={option.code}>
                        {option.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              );
            }
            return (
              <Input
                key={column.code}
                type={column.kind === 'date' ? 'date' : 'text'}
                aria-label={columnLabel}
                placeholder={column.unit ? `${column.label} (${column.unit})` : column.label}
                disabled={disabled}
                value={typeof cell === 'string' ? cell : ''}
                onChange={event => update(index, column.code, event.target.value)}
              />
            );
          })}
          <Button
            variant="ghost"
            tone="neutral"
            size="sm"
            disabled={disabled}
            onClick={() =>
              onChange({
                kind: 'table',
                rows: draft.rows.filter((_, at) => at !== index)
              })
            }
          >
            {t('common.remove')}
          </Button>
        </div>
      ))}
      <Button
        variant="ghost"
        tone="neutral"
        size="sm"
        disabled={disabled}
        onClick={() =>
          onChange({
            kind: 'table',
            rows: [
              ...draft.rows,
              Object.fromEntries(
                columns.map(column => [column.code, column.kind === 'boolean' ? false : ''])
              )
            ]
          })
        }
      >
        {t('attributeTypes.addRow')}
      </Button>
    </div>
  );
};

const ColumnsEditor = ({
  columns,
  onChange
}: {
  columns: ColumnDraft[];
  onChange: (columns: ColumnDraft[]) => void;
}) => {
  const update = (index: number, change: Partial<ColumnDraft>) =>
    onChange(columns.map((column, i) => (i === index ? { ...column, ...change } : column)));

  return (
    <div className={columnStyles.columns}>
      {columns.map((column, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: columns have no stable id until saved
        <div className={columnStyles.column} key={index}>
          <div className={columnStyles.main}>
            <Select
              value={column.kind}
              items={tableColumnKinds.map(kind => ({ value: kind, label: kind }))}
              disabled={column.saved}
              onValueChange={kind => kind && update(index, { kind: kind as ColumnDraft['kind'] })}
            >
              <SelectTrigger aria-label={t('attributeTypes.columnKind')} />
              <SelectContent>
                {tableColumnKinds.map(kind => (
                  <SelectItem key={kind} value={kind}>
                    {kind}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Input
              aria-label={t('attributeTypes.columnCode')}
              placeholder={t('attributeTypes.code')}
              value={column.code}
              readOnly={column.saved}
              onChange={event => update(index, { code: event.target.value })}
            />
            <Input
              aria-label={t('attributeTypes.columnLabel')}
              placeholder={t('common.label')}
              value={column.label}
              onChange={event => update(index, { label: event.target.value })}
            />
            <Switch
              checked={column.required}
              onCheckedChange={required => update(index, { required })}
            >
              {t('common.required')}
            </Switch>
            {column.saved ? (
              <span />
            ) : (
              <Button
                type="button"
                variant="ghost"
                tone="neutral"
                aria-label={t('attributeTypes.removeColumn')}
                onClick={() => onChange(columns.filter((_, i) => i !== index))}
              >
                ×
              </Button>
            )}
          </div>
          {column.kind === 'select' && (
            <div className={columnStyles.extra}>
              <Input
                className={columnStyles.wide}
                aria-label={t('attributeTypes.columnOptions')}
                placeholder={t('attributeTypes.smallSmallLargeLarge')}
                value={column.options}
                onChange={event => update(index, { options: event.target.value })}
              />
            </div>
          )}
          {(column.kind === 'decimal' || column.kind === 'integer') && (
            <div className={columnStyles.extra}>
              <Input
                className={columnStyles.unit}
                aria-label={t('attributeTypes.columnUnit')}
                placeholder={t('attributeTypes.unitForExampleG')}
                value={column.unit}
                onChange={event => update(index, { unit: event.target.value })}
              />
              <NumberField
                label={t('common.minimum2')}
                value={column.min}
                onValueChange={min => update(index, { min })}
              />
              <NumberField
                label={t('attributeTypes.maximum2')}
                value={column.max}
                onValueChange={max => update(index, { max })}
              />
            </div>
          )}
          {column.kind === 'text' && (
            <div className={columnStyles.extra}>
              <NumberField
                label={t('attributeTypes.maximumLength')}
                min={1}
                step={1}
                value={column.maxLength}
                onValueChange={maxLength => update(index, { maxLength })}
              />
              <Input
                className={columnStyles.wide}
                aria-label={t('attributeTypes.columnPattern')}
                placeholder={t('attributeTypes.patternForExampleSml')}
                value={column.pattern}
                onChange={event => update(index, { pattern: event.target.value })}
              />
            </div>
          )}
        </div>
      ))}
      <div>
        <Button
          type="button"
          variant="outline"
          tone="neutral"
          size="sm"
          onClick={() => onChange([...columns, emptyColumnDraft()])}
        >
          {t('attributeTypes.addColumn')}
        </Button>
      </div>
    </div>
  );
};

const Settings = ({ draft, change }: SettingsProps) => (
  <ColumnsEditor columns={draft.columns} onChange={columns => change({ columns })} />
);

export const tableWidget = defineWidget<Config>({
  Input: ValueField,
  draftFrom: (value, config) => ({
    kind: 'table',
    rows: Array.isArray(value)
      ? value
          .filter(isRecord)
          .map(row =>
            Object.fromEntries(
              config.columns.map(column => [column.code, tableCell(column.kind, row[column.code])])
            )
          )
      : []
  }),
  valueFrom: (draft, config) =>
    draft.kind === 'table'
      ? draft.rows.map(row =>
          Object.fromEntries(
            config.columns.flatMap(column => {
              const cell = tableCellValue(column.kind, row[column.code]);
              return cell === undefined ? [] : [[column.code, cell]];
            })
          )
        )
      : undefined,
  isEmpty: isEmptyDraft,
  settings: {
    fromConfig: config => ({
      columns: config.columns.map(column => ({
        code: column.code,
        label: column.label,
        kind: column.kind,
        required: column.required,
        unit: column.unit ?? '',
        min: column.min ?? null,
        max: column.max ?? null,
        maxLength: column.max_length ?? null,
        pattern: column.pattern ?? '',
        options: (column.options ?? [])
          .map(option =>
            option.label === option.code ? option.code : `${option.code}=${option.label}`
          )
          .join(', '),
        saved: true
      }))
    }),
    toConfig: draft => ({
      columns: draft.columns.map(column => {
        const numberColumn = column.kind === 'integer' || column.kind === 'decimal';
        return {
          code: column.code,
          label: column.label,
          kind: column.kind,
          required: column.required,
          ...(column.unit === '' ? {} : { unit: column.unit }),
          ...(column.kind === 'select' ? { options: parseColumnOptions(column.options) } : {}),
          ...(numberColumn && column.min !== null ? { min: column.min } : {}),
          ...(numberColumn && column.max !== null ? { max: column.max } : {}),
          ...(column.kind === 'text' && column.maxLength !== null
            ? { max_length: column.maxLength }
            : {}),
          ...(column.kind === 'text' && column.pattern !== '' ? { pattern: column.pattern } : {})
        };
      }),
      ...severityOf(draft)
    }),
    Component: Settings,
    severity: true
  },
  sample: draft => [t('attributeTypes.columnCount', { count: draft.columns.length }), '']
});
