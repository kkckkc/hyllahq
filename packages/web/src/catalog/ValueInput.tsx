import type { Attribute } from '@hyllahq/api-types/attributesContract';
import { unitsInFamily } from '@hyllahq/api-types/measurementUnits';
import { Button } from '@hyllahq/components/Button';
import { Checkbox } from '@hyllahq/components/Checkbox';
import { Input } from '@hyllahq/components/Input';
import { Select, SelectContent, SelectItem, SelectTrigger } from '@hyllahq/components/Select';
import { Switch } from '@hyllahq/components/Switch';
import styles from './EntityDetailPage.module.css';
import type { ValueDraft } from './valueDraft';

type Props = {
  attribute: Attribute;
  draft: ValueDraft;
  disabled: boolean;
  onChange: (draft: ValueDraft) => void;
};

const textInputType = (attribute: Attribute) => {
  if (attribute.type === 'date') return 'date';
  if (attribute.type === 'number') return 'text';
  return 'text';
};

/** The input that suits the type of the attribute. */
export const ValueInput = ({ attribute, draft, disabled, onChange }: Props) => {
  const label = attribute.label;

  if (draft.kind === 'boolean') {
    return (
      <Switch
        checked={draft.checked}
        disabled={disabled}
        aria-label={label}
        onCheckedChange={checked => onChange({ kind: 'boolean', checked })}
      />
    );
  }

  if (draft.kind === 'measurement' && attribute.type === 'measurement') {
    const units = unitsInFamily(attribute.config.family);
    return (
      <div className={styles.inline}>
        <Input
          inputMode="decimal"
          aria-label={label}
          disabled={disabled}
          value={draft.amount}
          onChange={event => onChange({ ...draft, amount: event.target.value })}
        />
        <Select
          value={draft.unit}
          disabled={disabled}
          onValueChange={unit => onChange({ ...draft, unit: String(unit) })}
        >
          <SelectTrigger aria-label={`${label} unit`} />
          <SelectContent>
            {units.map(unit => (
              <SelectItem key={unit} value={unit}>
                {unit}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
    );
  }

  if (draft.kind === 'list' && attribute.type === 'multi_select') {
    return (
      <fieldset className={styles.options} aria-label={label}>
        {attribute.config.options.map(option => (
          <Checkbox
            key={option.code}
            disabled={disabled || (option.retired && !draft.items.includes(option.code))}
            checked={draft.items.includes(option.code)}
            onCheckedChange={checked =>
              onChange({
                kind: 'list',
                items: checked
                  ? [...draft.items, option.code]
                  : draft.items.filter(code => code !== option.code)
              })
            }
          >
            {option.label}
          </Checkbox>
        ))}
      </fieldset>
    );
  }

  if (draft.kind === 'list') {
    // Records are referred to by id; several are separated with commas
    return (
      <Input
        aria-label={label}
        disabled={disabled}
        placeholder={
          attribute.type === 'entity_reference' && attribute.config.multiple
            ? 'Record ids, separated by commas'
            : 'Record id'
        }
        value={draft.items.join(', ')}
        onChange={event =>
          onChange({
            kind: 'list',
            items: event.target.value
              .split(',')
              .map(item => item.trim())
              .filter(item => item !== '')
          })
        }
      />
    );
  }

  if (draft.kind === 'price') {
    const currencies = attribute.type === 'price' ? (attribute.config.currencies ?? []) : [];
    const update = (index: number, patch: Partial<{ amount: string; currency: string }>) =>
      onChange({
        kind: 'price',
        rows: draft.rows.map((row, at) => (at === index ? { ...row, ...patch } : row))
      });
    return (
      <div className={styles.rows}>
        {draft.rows.map((row, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: rows have no identity of their own
          <div key={index} className={styles.inline}>
            <Input
              inputMode="decimal"
              aria-label={`${label} amount`}
              disabled={disabled}
              value={row.amount}
              onChange={event => update(index, { amount: event.target.value })}
            />
            {currencies.length > 0 ? (
              <Select
                value={row.currency}
                disabled={disabled}
                onValueChange={currency => update(index, { currency: String(currency) })}
              >
                <SelectTrigger aria-label={`${label} currency`} />
                <SelectContent>
                  {currencies.map(currency => (
                    <SelectItem key={currency} value={currency}>
                      {currency}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : (
              <Input
                aria-label={`${label} currency`}
                maxLength={3}
                disabled={disabled}
                value={row.currency}
                onChange={event => update(index, { currency: event.target.value.toUpperCase() })}
              />
            )}
            <Button
              variant="ghost"
              tone="neutral"
              size="sm"
              disabled={disabled}
              onClick={() =>
                onChange({
                  kind: 'price',
                  rows: draft.rows.filter((_, at) => at !== index)
                })
              }
            >
              Remove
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
              kind: 'price',
              rows: [...draft.rows, { amount: '', currency: currencies[0] ?? '' }]
            })
          }
        >
          Add price
        </Button>
      </div>
    );
  }

  if (draft.kind === 'table' && attribute.type === 'table') {
    const { columns } = attribute.config;
    const update = (index: number, code: string, cell: string | boolean) =>
      onChange({
        kind: 'table',
        rows: draft.rows.map((row, at) => (at === index ? { ...row, [code]: cell } : row))
      });
    return (
      <div className={styles.rows}>
        {draft.rows.map((row, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: rows have no identity of their own
          <div key={index} className={styles.inline}>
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
              Remove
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
          Add row
        </Button>
      </div>
    );
  }

  if (draft.kind !== 'text') return null;

  if (attribute.type === 'select') {
    return (
      <Select
        value={draft.text === '' ? null : draft.text}
        disabled={disabled}
        onValueChange={value => onChange({ kind: 'text', text: String(value) })}
      >
        <SelectTrigger aria-label={label} placeholder="Select an option" />
        <SelectContent>
          {attribute.config.options.map(option => (
            <SelectItem key={option.code} value={option.code} disabled={option.retired}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    );
  }

  if (attribute.type === 'rich_text') {
    return (
      <textarea
        className={styles.textarea}
        aria-label={label}
        rows={4}
        disabled={disabled}
        value={draft.text}
        onChange={event => onChange({ kind: 'text', text: event.target.value })}
      />
    );
  }

  if (attribute.type === 'asset_reference') {
    return (
      <Input
        aria-label={label}
        placeholder="Asset id"
        disabled={disabled}
        value={draft.text}
        onChange={event => onChange({ kind: 'text', text: event.target.value })}
      />
    );
  }

  return (
    <Input
      type={textInputType(attribute)}
      inputMode={attribute.type === 'number' ? 'decimal' : undefined}
      maxLength={attribute.type === 'text' ? attribute.config.max_length : undefined}
      aria-label={label}
      disabled={disabled}
      value={draft.text}
      onChange={event => onChange({ kind: 'text', text: event.target.value })}
    />
  );
};
