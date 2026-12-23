import { t } from '../i18n/i18n';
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
import { DialogCancel, DialogConfirm } from '@hyllahq/components/DialogButtons';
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
    <FieldsetLegend>{t('relations.noneCheckedAllowsAny', { legend })}</FieldsetLegend>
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
          <DialogTitle>{type ? type.label : t('relations.newRelationType')}</DialogTitle>
          <DialogDescription>
            {type ? t('relations.onlyTheNamesChangeTo') : t('relations.aRelationTypeLinksTwo')}
          </DialogDescription>
        </DialogHeader>
        <DialogForm onSubmit={submit}>
          <DialogBody>
            <Field>
              <FieldLabel>{t('common.name')}</FieldLabel>
              <Input required value={label} onChange={event => setLabel(event.target.value)} />
            </Field>
            <CodeField code={code} locked={locked} onChange={setCode} />
            <Field>
              <FieldLabel>{t('relations.sourceEndReadsForExample')}</FieldLabel>
              <Input value={sourceLabel} onChange={event => setSourceLabel(event.target.value)} />
            </Field>
            <Field>
              <FieldLabel>{t('relations.targetEndReadsForExample')}</FieldLabel>
              <Input value={targetLabel} onChange={event => setTargetLabel(event.target.value)} />
            </Field>
            {!type && (
              <>
                <EntityTypeChecks
                  legend={t('relations.allowedSources')}
                  entityTypes={entityTypes}
                  selected={sources}
                  onChange={setSources}
                />
                <EntityTypeChecks
                  legend={t('relations.allowedTargets')}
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
                  {t('relations.atMostOneRelationBetween')}
                </label>
                <label className={styles.inline}>
                  <input
                    type="checkbox"
                    checked={acyclic}
                    onChange={event => setAcyclic(event.target.checked)}
                  />
                  {t('relations.cannotFormACycleFor')}
                </label>
                <Fieldset variant="section">
                  <FieldsetLegend>{t('relations.attributesOfEachRelation')}</FieldsetLegend>
                  <FieldsetAction>
                    <Button
                      type="button"
                      variant="ghost"
                      tone="neutral"
                      size="sm"
                      onClick={() => setFields([...fields, emptyFieldDraft()])}
                    >
                      {t('relations.addAttribute')}
                    </Button>
                  </FieldsetAction>
                  {fields.map((field, index) => (
                    // biome-ignore lint/suspicious/noArrayIndexKey: rows are only edited in place
                    <div key={index} className={styles.fieldRow}>
                      <Input
                        aria-label={t('relations.attributeName')}
                        placeholder={t('relations.nameForExampleQuantity')}
                        value={field.label}
                        onChange={event => updateField(index, { label: event.target.value })}
                      />
                      <select
                        aria-label={t('relations.attributeKind')}
                        className={styles.select}
                        value={field.kind}
                        onChange={event =>
                          updateField(index, {
                            kind: event.target.value as FieldDraft['kind']
                          })
                        }
                      >
                        <option value="integer">{t('relations.wholeNumber')}</option>
                        <option value="decimal">{t('relations.decimal')}</option>
                        <option value="text">{t('relations.text')}</option>
                        <option value="boolean">{t('relations.yesOrNo')}</option>
                      </select>
                      {(field.kind === 'integer' || field.kind === 'decimal') && (
                        <Input
                          aria-label={t('common.minimum2')}
                          placeholder={t('common.minimum2')}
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
                        {t('common.required')}
                      </label>
                      <Button
                        type="button"
                        variant="ghost"
                        tone="danger"
                        size="sm"
                        onClick={() => setFields(fields.filter((_, at) => at !== index))}
                      >
                        {t('common.remove')}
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
            <DialogCancel onClick={onClose}>{t('common.cancel')}</DialogCancel>
            <DialogConfirm
              type="submit"
              disabled={
                save.isPending || label.trim() === '' || (!type && code === '') || problem !== null
              }
            >
              {type ? t('common.save') : t('common.create')}
            </DialogConfirm>
          </DialogActions>
        </DialogForm>
      </DialogContent>
    </Dialog>
  );
};
