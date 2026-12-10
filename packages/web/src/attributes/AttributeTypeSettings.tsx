import {
  isMeasurementFamily,
  measurementFamilies,
  measurementFamilyNames,
  unitsInFamily
} from '@hyllahq/api-types/measurementUnits';
import { tableColumnKinds } from '@hyllahq/api-types/attributesContract';
import { Button } from '@hyllahq/components/Button';
import { Field, FieldDescription, FieldLabel } from '@hyllahq/components/Field';
import { Input } from '@hyllahq/components/Input';
import { NumberField } from '@hyllahq/components/NumberField';
import { Select, SelectContent, SelectItem, SelectTrigger } from '@hyllahq/components/Select';
import { Switch } from '@hyllahq/components/Switch';
import { useQuery } from '@tanstack/react-query';
import { entityTypesQuery } from '../entities/entityTypeQueries';
import styles from './AttributeDialog.module.css';
import {
  type ColumnDraft,
  type Draft,
  defaultUnitFor,
  emptyColumnDraft,
  type OptionDraft
} from './attributeDraft';

const OptionsEditor = ({
  options,
  onChange
}: {
  options: OptionDraft[];
  onChange: (options: OptionDraft[]) => void;
}) => {
  const update = (index: number, change: Partial<OptionDraft>) =>
    onChange(options.map((option, i) => (i === index ? { ...option, ...change } : option)));

  return (
    <div className={styles.options}>
      {options.map((option, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: options have no stable id until saved
        <div className={styles.option} key={index}>
          <Input
            aria-label="Option code"
            placeholder="code"
            value={option.code}
            readOnly={option.saved}
            onChange={event => update(index, { code: event.target.value })}
          />
          <Input
            aria-label="Option label"
            placeholder="Label"
            value={option.label}
            onChange={event => update(index, { label: event.target.value })}
          />
          <Switch checked={option.retired} onCheckedChange={retired => update(index, { retired })}>
            Retired
          </Switch>
          {option.saved ? (
            <span />
          ) : (
            <Button
              type="button"
              variant="ghost"
              tone="neutral"
              aria-label="Remove option"
              onClick={() => onChange(options.filter((_, i) => i !== index))}
            >
              ×
            </Button>
          )}
        </div>
      ))}
      <div>
        <Button
          type="button"
          variant="outline"
          tone="neutral"
          size="sm"
          onClick={() =>
            onChange([...options, { code: '', label: '', retired: false, saved: false }])
          }
        >
          Add option
        </Button>
      </div>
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
    <div className={styles.options}>
      {columns.map((column, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: columns have no stable id until saved
        <div className={styles.option} key={index}>
          <Input
            aria-label="Column code"
            placeholder="code"
            value={column.code}
            readOnly={column.saved}
            onChange={event => update(index, { code: event.target.value })}
          />
          <Input
            aria-label="Column label"
            placeholder="Label"
            value={column.label}
            onChange={event => update(index, { label: event.target.value })}
          />
          <select
            aria-label="Column kind"
            value={column.kind}
            disabled={column.saved}
            onChange={event => update(index, { kind: event.target.value as ColumnDraft['kind'] })}
          >
            {tableColumnKinds.map(kind => (
              <option key={kind} value={kind}>
                {kind}
              </option>
            ))}
          </select>
          <Switch
            checked={column.required}
            onCheckedChange={required => update(index, { required })}
          >
            Required
          </Switch>
          {column.kind === 'select' && (
            <Input
              aria-label="Column options"
              placeholder="small=Small, large=Large"
              value={column.options}
              onChange={event => update(index, { options: event.target.value })}
            />
          )}
          {(column.kind === 'decimal' || column.kind === 'integer') && (
            <Input
              aria-label="Column unit"
              placeholder="unit, for example g"
              value={column.unit}
              onChange={event => update(index, { unit: event.target.value })}
            />
          )}
          {column.saved ? (
            <span />
          ) : (
            <Button
              type="button"
              variant="ghost"
              tone="neutral"
              aria-label="Remove column"
              onClick={() => onChange(columns.filter((_, i) => i !== index))}
            >
              ×
            </Button>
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
          Add column
        </Button>
      </div>
    </div>
  );
};

const EntityReferenceSettings = ({
  draft,
  editing,
  change
}: {
  draft: Draft;
  editing: boolean;
  change: (change: Partial<Draft>) => void;
}) => {
  const { data: entityTypes = [] } = useQuery(entityTypesQuery);
  return (
    <>
      <fieldset>
        <legend>Allowed entity types</legend>
        {entityTypes.map(entityType => (
          <label key={entityType.code} style={{ display: 'block' }}>
            <input
              type="checkbox"
              checked={draft.entityTypes.includes(entityType.code)}
              onChange={event =>
                change({
                  entityTypes: event.target.checked
                    ? [...draft.entityTypes, entityType.code]
                    : draft.entityTypes.filter(code => code !== entityType.code)
                })
              }
            />{' '}
            {entityType.label}
          </label>
        ))}
      </fieldset>
      <Switch
        checked={draft.multiple}
        disabled={editing}
        onCheckedChange={multiple => change({ multiple })}
      >
        Allow several entities
      </Switch>
    </>
  );
};

export const TypeSettings = ({
  draft,
  editing,
  change
}: {
  draft: Draft;
  editing: boolean;
  change: (change: Partial<Draft>) => void;
}) => {
  switch (draft.type) {
    case 'text':
      return (
        <NumberField
          label="Maximum length"
          min={1}
          step={1}
          value={draft.maxLength}
          onValueChange={maxLength => change({ maxLength })}
        />
      );
    case 'number':
      return (
        <div className={styles.row}>
          <NumberField
            label="Decimal places"
            min={0}
            max={10}
            step={1}
            value={draft.decimals}
            onValueChange={decimals => change({ decimals: decimals ?? 0 })}
          />
          <span />
          <NumberField label="Minimum" value={draft.min} onValueChange={min => change({ min })} />
          <NumberField label="Maximum" value={draft.max} onValueChange={max => change({ max })} />
        </div>
      );
    case 'measurement':
      return (
        <div className={styles.row}>
          <Field>
            <FieldLabel>Unit family</FieldLabel>
            <Select
              value={draft.family}
              items={measurementFamilyNames.map(value => ({
                value,
                label: measurementFamilies[value].label
              }))}
              // Not editable once saved: stored values depend on it
              disabled={editing}
              onValueChange={family => {
                if (family && isMeasurementFamily(family)) {
                  change({ family, unit: defaultUnitFor(family) });
                }
              }}
            >
              <SelectTrigger />
              <SelectContent>
                {measurementFamilyNames.map(name => (
                  <SelectItem key={name} value={name}>
                    {measurementFamilies[name].label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field>
            <FieldLabel>Default unit</FieldLabel>
            <Select value={draft.unit} onValueChange={unit => unit && change({ unit })}>
              <SelectTrigger />
              <SelectContent>
                {unitsInFamily(draft.family).map(unit => (
                  <SelectItem key={unit} value={unit}>
                    {unit}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
        </div>
      );
    case 'select':
    case 'multi_select':
      return <OptionsEditor options={draft.options} onChange={options => change({ options })} />;
    case 'table':
      return <ColumnsEditor columns={draft.columns} onChange={columns => change({ columns })} />;
    case 'entity_reference':
      return <EntityReferenceSettings draft={draft} editing={editing} change={change} />;
    case 'price':
      return (
        <Field>
          <FieldLabel>Accepted currencies</FieldLabel>
          <Input
            placeholder="EUR, SEK"
            value={draft.currencies}
            onChange={event => change({ currencies: event.target.value })}
          />
          <FieldDescription>Leave empty to accept any currency.</FieldDescription>
        </Field>
      );
    default:
      return null;
  }
};
