import type { RelationType } from '@hyllahq/api-types/relationsContract';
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
import { Field, FieldLabel } from '@hyllahq/components/Field';
import { Fieldset, FieldsetAction, FieldsetLegend } from '@hyllahq/components/Fieldset';
import { Input } from '@hyllahq/components/Input';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import dialogStyles from '../attributes/AttributeDialog.module.css';
import { errorMessage } from '../attributes/attributeQueries';
import { api } from '../lib/apiClient';
import { CodeField, useCodeDraft } from '../lib/CodeField';
import styles from './RelationTypesPage.module.css';
import { emptyFieldDraft, type FieldDraft, fieldsProblem, toFields } from './relationTypeDraft';
import { useWorkspaceId } from '../workspaces/currentWorkspace';

const EntityTypeChecks = ({
  legend,
  entityTypes,
  selected,
  onChange
}: {
  legend: string;
  entityTypes: { code: string; label: string }[];
  selected: string[];
  onChange: (codes: string[]) => void;
}) => (
  <Fieldset>
    <FieldsetLegend>{legend} (none checked allows any)</FieldsetLegend>
    <div className={styles.checks}>
      {entityTypes.map(entityType => (
        <label key={entityType.code} className={styles.inline}>
          <input
            type="checkbox"
            checked={selected.includes(entityType.code)}
            onChange={event =>
              onChange(
                event.target.checked
                  ? [...selected, entityType.code]
                  : selected.filter(code => code !== entityType.code)
              )
            }
          />
          {entityType.label}
        </label>
      ))}
    </div>
  </Fieldset>
);

/** Creates a relation type, or renames the ends of an existing one. */
export const RelationTypeDialog = ({
  type,
  entityTypes,
  onClose
}: {
  /** Null to create a new type */
  type: RelationType | null;
  entityTypes: { code: string; label: string }[];
  onClose: () => void;
}) => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  const [label, setLabel] = useState(type?.label ?? '');
  const [sourceLabel, setSourceLabel] = useState(type?.source_label ?? '');
  const [targetLabel, setTargetLabel] = useState(type?.target_label ?? '');
  const [sources, setSources] = useState<string[]>([]);
  const [targets, setTargets] = useState<string[]>([]);
  const [fields, setFields] = useState<FieldDraft[]>([]);
  const [uniquePair, setUniquePair] = useState(false);
  const [acyclic, setAcyclic] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const { code, setCode, locked } = useCodeDraft(label, type?.code);
  const problem = type ? null : fieldsProblem(fields);

  const save = useMutation({
    mutationFn: async () => {
      if (type) {
        await api.relationTypes.update({
          workspace,
          type: type.code,
          label,
          source_label: sourceLabel,
          target_label: targetLabel
        });
        return;
      }
      await api.relationTypes.create({
        workspace,
        code,
        label,
        source_label: sourceLabel.trim() === '' ? undefined : sourceLabel,
        target_label: targetLabel.trim() === '' ? undefined : targetLabel,
        source_entity_types: sources,
        target_entity_types: targets,
        fields: toFields(fields),
        unique_endpoint_pair: uniquePair,
        acyclic
      });
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['relationTypes'] });
      onClose();
    },
    onError: setError
  });

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    save.mutate();
  };

  const updateField = (index: number, change: Partial<FieldDraft>) =>
    setFields(fields.map((field, at) => (at === index ? { ...field, ...change } : field)));

  return (
    <Dialog open onOpenChange={open => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{type ? type.label : 'New relation type'}</DialogTitle>
          <DialogDescription>
            {type
              ? 'Only the names change. To change the structure, delete the type while it has no relations and create it again.'
              : 'A relation type links two entities in one direction, and can carry attributes such as a quantity.'}
          </DialogDescription>
        </DialogHeader>
        <DialogForm onSubmit={submit}>
          <DialogBody>
            <Field>
              <FieldLabel>Name</FieldLabel>
              <Input required value={label} onChange={event => setLabel(event.target.value)} />
            </Field>
            <CodeField code={code} locked={locked} onChange={setCode} />
            <Field>
              <FieldLabel>Source end reads (for example Accessories)</FieldLabel>
              <Input value={sourceLabel} onChange={event => setSourceLabel(event.target.value)} />
            </Field>
            <Field>
              <FieldLabel>Target end reads (for example Accessory of)</FieldLabel>
              <Input value={targetLabel} onChange={event => setTargetLabel(event.target.value)} />
            </Field>
            {!type && (
              <>
                <EntityTypeChecks
                  legend="Allowed sources"
                  entityTypes={entityTypes}
                  selected={sources}
                  onChange={setSources}
                />
                <EntityTypeChecks
                  legend="Allowed targets"
                  entityTypes={entityTypes}
                  selected={targets}
                  onChange={setTargets}
                />
                <label className={styles.inline}>
                  <input
                    type="checkbox"
                    checked={uniquePair}
                    onChange={event => setUniquePair(event.target.checked)}
                  />
                  At most one relation between the same two entities
                </label>
                <label className={styles.inline}>
                  <input
                    type="checkbox"
                    checked={acyclic}
                    onChange={event => setAcyclic(event.target.checked)}
                  />
                  Cannot form a cycle (for bundles and kits)
                </label>
                <Fieldset variant="section">
                  <FieldsetLegend>Attributes of each relation</FieldsetLegend>
                  <FieldsetAction>
                    <Button
                      type="button"
                      variant="ghost"
                      tone="neutral"
                      size="sm"
                      onClick={() => setFields([...fields, emptyFieldDraft()])}
                    >
                      Add attribute
                    </Button>
                  </FieldsetAction>
                  {fields.map((field, index) => (
                    // biome-ignore lint/suspicious/noArrayIndexKey: rows are only edited in place
                    <div key={index} className={styles.fieldRow}>
                      <Input
                        aria-label="Attribute name"
                        placeholder="Name, for example Quantity"
                        value={field.label}
                        onChange={event => updateField(index, { label: event.target.value })}
                      />
                      <select
                        aria-label="Attribute kind"
                        className={styles.select}
                        value={field.kind}
                        onChange={event =>
                          updateField(index, {
                            kind: event.target.value as FieldDraft['kind']
                          })
                        }
                      >
                        <option value="integer">Whole number</option>
                        <option value="decimal">Decimal</option>
                        <option value="text">Text</option>
                        <option value="boolean">Yes or no</option>
                      </select>
                      {(field.kind === 'integer' || field.kind === 'decimal') && (
                        <Input
                          aria-label="Minimum"
                          placeholder="Minimum"
                          value={field.min}
                          onChange={event => updateField(index, { min: event.target.value })}
                        />
                      )}
                      <label className={styles.inline}>
                        <input
                          type="checkbox"
                          checked={field.required}
                          onChange={event =>
                            updateField(index, {
                              required: event.target.checked
                            })
                          }
                        />
                        Required
                      </label>
                      <Button
                        type="button"
                        variant="ghost"
                        tone="danger"
                        size="sm"
                        onClick={() => setFields(fields.filter((_, at) => at !== index))}
                      >
                        Remove
                      </Button>
                    </div>
                  ))}
                </Fieldset>
              </>
            )}
            {(problem ?? error) !== null && (
              <p className={dialogStyles.error} role="alert">
                {problem ?? errorMessage(error)}
              </p>
            )}
          </DialogBody>
          <DialogActions>
            <Button type="button" variant="ghost" tone="neutral" onClick={onClose}>
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={
                save.isPending || label.trim() === '' || (!type && code === '') || problem !== null
              }
            >
              {type ? 'Save' : 'Create'}
            </Button>
          </DialogActions>
        </DialogForm>
      </DialogContent>
    </Dialog>
  );
};
