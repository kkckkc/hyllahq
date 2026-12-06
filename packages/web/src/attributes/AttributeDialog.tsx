import type {
  Attribute,
  AttributeGroup,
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
  DialogContent,
  DialogDescription,
  DialogTitle
} from '@hyllahq/components/Dialog';
import { Field, FieldDescription, FieldLabel } from '@hyllahq/components/Field';
import { Form } from '@hyllahq/components/Form';
import { Input } from '@hyllahq/components/Input';
import { NumberField } from '@hyllahq/components/NumberField';
import { Select, SelectContent, SelectItem, SelectTrigger } from '@hyllahq/components/Select';
import { Switch } from '@hyllahq/components/Switch';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { api } from '../lib/apiClient';
import styles from './AttributeDialog.module.css';
import {
  codeFromLabel,
  configFrom,
  createPayload,
  type Draft,
  defaultUnitFor,
  draftFrom,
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

export const AttributeDialog = ({ attribute, groups, onClose }: Props) => {
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState<Draft>(() =>
    attribute ? draftFrom(attribute) : emptyDraft()
  );
  const [codeEdited, setCodeEdited] = useState(attribute !== null);
  const editing = attribute !== null;

  const change = (changes: Partial<Draft>) => setDraft(current => ({ ...current, ...changes }));

  const save = useMutation({
    mutationFn: () =>
      attribute
        ? api.attributes.update({
            workspace: WORKSPACE,
            id: attribute.id,
            label: draft.label,
            description: draft.description,
            group_ids: draft.groupIds,
            localizable: draft.localizable,
            scopable: draft.scopable,
            archived: draft.archived,
            config: configFrom(draft)
          })
        : api.attributes.create({ workspace: WORKSPACE, ...createPayload(draft) }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['attributes'] });
      onClose();
    }
  });

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    save.mutate();
  };

  return (
    <Dialog open onOpenChange={open => !open && onClose()}>
      <DialogContent size="lg">
        <DialogTitle>{editing ? `Edit ${attribute.label}` : 'New attribute'}</DialogTitle>
        <DialogDescription>
          {editing
            ? 'The code and type are permanent.'
            : 'The code and type cannot be changed afterwards.'}
        </DialogDescription>
        <Form onSubmit={submit}>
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
          {editing && (
            <Switch checked={draft.archived} onCheckedChange={archived => change({ archived })}>
              Archived
            </Switch>
          )}
          {save.error && (
            <p className={styles.error} role="alert">
              {errorMessage(save.error)}
            </p>
          )}
          <DialogActions>
            <Button type="button" variant="ghost" tone="neutral" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={save.isPending}>
              {editing ? 'Save' : 'Create'}
            </Button>
          </DialogActions>
        </Form>
      </DialogContent>
    </Dialog>
  );
};
