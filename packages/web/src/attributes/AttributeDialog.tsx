import type {
  Attribute,
  AttributeGroup,
  AttributeMigrationReport,
  AttributeType
} from '@hyllahq/api-types/attributesContract';
import {
  isMeasurementFamily,
  measurementFamilies,
  measurementFamilyNames,
  unitsInFamily
} from '@hyllahq/api-types/measurementUnits';
import { Button } from '@hyllahq/components/Button';
import {
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogForm,
  DialogHeader,
  DialogTitle
} from '@hyllahq/components/Dialog';
import { Field, FieldDescription, FieldLabel } from '@hyllahq/components/Field';
import { tableColumnKinds } from '@hyllahq/api-types/attributesContract';
import { Input } from '@hyllahq/components/Input';
import { NumberField } from '@hyllahq/components/NumberField';
import { Select, SelectContent, SelectItem, SelectTrigger } from '@hyllahq/components/Select';
import { Switch } from '@hyllahq/components/Switch';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { entityTypesQuery } from '../entities/entityTypeQueries';
import { api } from '../lib/apiClient';
import styles from './AttributeDialog.module.css';
import {
  codeFromLabel,
  configFrom,
  createPayload,
  type ColumnDraft,
  type Draft,
  defaultUnitFor,
  draftFrom,
  emptyColumnDraft,
  emptyDraft,
  type OptionDraft,
  typeLabels,
  withPrimaryGroup
} from './attributeDraft';
import { errorMessage, WORKSPACE } from './attributeQueries';

const NO_GROUP = '__none__';

const typeItems = (Object.keys(typeLabels) as AttributeType[]).map(value => ({
  value,
  label: typeLabels[value]
}));

type Props = {
  /** The attribute to edit, or null to create one */
  attribute: Attribute | null;
  groups: AttributeGroup[];
  /** The group a new attribute starts in */
  defaultGroupId?: string | undefined;
  onClose: () => void;
};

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

const TypeSettings = ({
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

export const AttributeDialog = ({ attribute, groups, defaultGroupId, onClose }: Props) => {
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState<Draft>(() =>
    attribute
      ? draftFrom(attribute)
      : { ...emptyDraft(), groupIds: defaultGroupId ? [defaultGroupId] : [] }
  );
  const [codeEdited, setCodeEdited] = useState(attribute !== null);
  const editing = attribute !== null;

  // A change of the locale or channel settings of an attribute with values is previewed first
  const [migration, setMigration] = useState<AttributeMigrationReport | null>(null);

  // Changing anything after a preview makes it stale
  const change = (changes: Partial<Draft>) => {
    setMigration(null);
    setDraft(current => ({ ...current, ...changes }));
  };

  const save = useMutation({
    mutationFn: async (confirmed: boolean) => {
      const flagsChanged =
        attribute !== null &&
        (draft.localizable !== attribute.localizable || draft.scopable !== attribute.scopable);
      if (attribute && flagsChanged) {
        const target = {
          workspace: WORKSPACE,
          id: attribute.id,
          localizable: draft.localizable,
          scopable: draft.scopable
        };
        if (!confirmed) {
          const report = await api.attributes.previewMigration(target);
          if (report.value_count > 0) {
            setMigration(report);
            return 'review' as const;
          }
        } else {
          await api.attributes.applyMigration({ ...target, discard_incompatible: true });
        }
      }
      await (attribute
        ? api.attributes.update({
            workspace: WORKSPACE,
            id: attribute.id,
            label: draft.label,
            description: draft.description,
            group_ids: draft.groupIds,
            localizable: draft.localizable,
            scopable: draft.scopable,
            key_attribute: draft.keyAttribute,
            overridable: draft.overridable,
            archived: draft.archived,
            config: configFrom(draft)
          })
        : api.attributes.create({ workspace: WORKSPACE, ...createPayload(draft) }));
      return 'saved' as const;
    },
    onSuccess: async result => {
      if (result === 'review') return;
      await queryClient.invalidateQueries({ queryKey: ['attributes'] });
      await queryClient.invalidateQueries({ queryKey: ['audit'] });
      onClose();
    }
  });

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    save.mutate(migration !== null);
  };

  return (
    <Dialog open onOpenChange={open => !open && onClose()}>
      <DialogContent size="lg">
        <DialogHeader>
          <DialogTitle>{editing ? `Edit ${attribute.label}` : 'New attribute'}</DialogTitle>
          <DialogDescription>
            {editing
              ? 'The code and type are permanent.'
              : 'The code and type cannot be changed afterwards.'}
          </DialogDescription>
        </DialogHeader>
        <DialogForm onSubmit={submit}>
          <DialogBody>
            <Field>
              <FieldLabel>Label</FieldLabel>
              <Input
                required
                value={draft.label}
                onChange={event =>
                  change({
                    label: event.target.value,
                    ...(codeEdited ? {} : { code: codeFromLabel(event.target.value) })
                  })
                }
              />
            </Field>
            <div className={styles.row}>
              <Field>
                <FieldLabel>Code</FieldLabel>
                <Input
                  required
                  readOnly={editing}
                  pattern="[a-z][a-z0-9_]*"
                  maxLength={64}
                  value={draft.code}
                  onChange={event => {
                    setCodeEdited(true);
                    change({ code: event.target.value });
                  }}
                />
              </Field>
              <Field>
                <FieldLabel>Type</FieldLabel>
                <Select
                  value={draft.type}
                  items={typeItems}
                  disabled={editing}
                  onValueChange={type => type && change({ type: type as AttributeType })}
                >
                  <SelectTrigger />
                  <SelectContent>
                    {typeItems.map(item => (
                      <SelectItem key={item.value} value={item.value}>
                        {item.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
            </div>
            <Field>
              <FieldLabel>Description</FieldLabel>
              <Input
                value={draft.description}
                onChange={event => change({ description: event.target.value })}
              />
            </Field>
            <Field>
              <FieldLabel>Group</FieldLabel>
              <Select
                value={draft.groupIds[0] ?? NO_GROUP}
                items={[
                  { value: NO_GROUP, label: 'No group' },
                  ...groups.map(group => ({ value: group.id, label: group.label }))
                ]}
                onValueChange={value =>
                  change({
                    groupIds: withPrimaryGroup(draft.groupIds, value === NO_GROUP ? null : value)
                  })
                }
              >
                <SelectTrigger />
                <SelectContent>
                  <SelectItem value={NO_GROUP}>No group</SelectItem>
                  {groups.map(group => (
                    <SelectItem key={group.id} value={group.id}>
                      {group.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            {draft.type !== 'rich_text' &&
              draft.type !== 'boolean' &&
              draft.type !== 'date' &&
              draft.type !== 'asset_reference' && (
                <div className={styles.section}>
                  <TypeSettings draft={draft} editing={editing} change={change} />
                </div>
              )}
            <Switch
              checked={draft.localizable}
              onCheckedChange={localizable => change({ localizable })}
            >
              Localisable (values differ per locale)
            </Switch>
            <Switch checked={draft.scopable} onCheckedChange={scopable => change({ scopable })}>
              Varies by channel
            </Switch>
            <Switch
              checked={draft.keyAttribute}
              onCheckedChange={keyAttribute => change({ keyAttribute })}
            >
              Key attribute (shown as a column in the record list)
            </Switch>
            <Switch
              checked={draft.overridable}
              onCheckedChange={overridable => change({ overridable })}
            >
              Overridable (a variant can set its own value instead of the inherited one)
            </Switch>
            {editing && (
              <Switch checked={draft.archived} onCheckedChange={archived => change({ archived })}>
                Archived
              </Switch>
            )}
            {migration && (
              <div className={styles.section} role="status">
                <strong>
                  {migration.value_count} stored{' '}
                  {migration.value_count === 1 ? 'value is' : 'values are'} affected
                </strong>
                {migration.problems.length > 0 ? (
                  <p>
                    {migration.problems.length} will be removed because they are set for a locale or
                    channel the attribute will no longer have. The change is recorded in the audit
                    log. Review it, then save again to apply it.
                  </p>
                ) : (
                  <p>All stored values are kept. Save again to apply the change.</p>
                )}
              </div>
            )}
            {save.error && (
              <p className={styles.error} role="alert">
                {errorMessage(save.error)}
              </p>
            )}
          </DialogBody>
          <DialogActions>
            <Button type="button" variant="ghost" tone="neutral" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={save.isPending}>
              {migration ? 'Apply migration' : editing ? 'Save' : 'Create'}
            </Button>
          </DialogActions>
        </DialogForm>
      </DialogContent>
    </Dialog>
  );
};
