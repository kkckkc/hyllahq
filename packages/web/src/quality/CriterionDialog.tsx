import { findAttributeType } from '@hyllahq/api-types/attributeTypes/registry';
import {
  criterionKindLabels,
  criterionKinds,
  type CriterionKind
} from '@hyllahq/api-types/quality';
import type { QualityCriterion } from '@hyllahq/api-types/qualityContract';
import { Button } from '@hyllahq/components/Button';
import { Checkbox } from '@hyllahq/components/Checkbox';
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
import { Fieldset, FieldsetLegend } from '@hyllahq/components/Fieldset';
import { NumberField } from '@hyllahq/components/NumberField';
import { Select, SelectContent, SelectItem, SelectTrigger } from '@hyllahq/components/Select';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { assetRolesQuery } from '../assets/entityAssetQueries';
import dialogStyles from '../attributes/AttributeDialog.module.css';
import { attributesQuery, errorMessage } from '../attributes/attributeQueries';
import { channelsQuery } from '../entities/entityTypeQueries';
import { api } from '../lib/apiClient';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { criterionOf, draftOf, emptyDraft } from './criterionDraft';

const EVERY = 'every';

const hints: Record<CriterionKind, string> = {
  completeness: 'The share of the values the channel requires that are filled.',
  text_length: 'A text must be long enough, and not too long.',
  image_count: 'The record must deliver enough images to the channel.',
  spelling: 'The share of texts without spelling mistakes, in the language of each locale.',
  rule_warnings: 'The share of values that break no validation rule.',
  translations_current: 'The share of translations whose source has not changed since.'
};

const Choice = ({
  label,
  items,
  value,
  onChange
}: {
  label: string;
  items: { value: string; label: string }[];
  value: string;
  onChange: (value: string) => void;
}) => (
  <Field>
    <FieldLabel>{label}</FieldLabel>
    <Select items={items} value={value} onValueChange={next => onChange(String(next))}>
      <SelectTrigger aria-label={label} />
      <SelectContent>
        {items.map(item => (
          <SelectItem key={item.value} value={item.value}>
            {item.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  </Field>
);

/** Adds a quality criterion to an entity type, or changes one. */
export const CriterionDialog = ({
  entityTypeId,
  criterion,
  onClose
}: {
  entityTypeId: string;
  /** Null to add one */
  criterion: QualityCriterion | null;
  onClose: () => void;
}) => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  const attributes = useQuery(attributesQuery(workspace));
  const channels = useQuery(channelsQuery(workspace));
  const roles = useQuery(assetRolesQuery(workspace));
  const [draft, setDraft] = useState(criterion ? draftOf(criterion) : emptyDraft);
  const change = (next: Partial<typeof draft>) => setDraft(current => ({ ...current, ...next }));
  const input = criterionOf(draft);

  // Text in some language: what can be measured and spell-checked
  const prose = (attributes.data ?? []).filter(
    attribute => !attribute.archived && findAttributeType(attribute.type)?.prose
  );

  const save = useMutation({
    mutationFn: () =>
      criterion
        ? api.quality.updateCriterion({ workspace, id: criterion.id, criterion: input! })
        : api.quality.createCriterion({
            workspace,
            entity_type_id: entityTypeId,
            criterion: input!
          }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['quality', workspace] });
      onClose();
    }
  });

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (input) save.mutate();
  };

  return (
    <Dialog open onOpenChange={open => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{criterion ? 'Change criterion' : 'New criterion'}</DialogTitle>
          <DialogDescription>{hints[draft.kind]}</DialogDescription>
        </DialogHeader>
        <DialogForm onSubmit={submit}>
          <DialogBody>
            <Choice
              label="Criterion"
              items={criterionKinds.map(kind => ({
                value: kind,
                label: criterionKindLabels[kind]
              }))}
              value={draft.kind}
              onChange={kind => change({ kind: kind as CriterionKind, min: null, max: null })}
            />
            <Choice
              label="Channel"
              items={[
                { value: EVERY, label: 'Every channel' },
                ...(channels.data ?? []).map(c => ({ value: c.code, label: c.label }))
              ]}
              value={draft.channel === '' ? EVERY : draft.channel}
              onChange={channel => change({ channel: channel === EVERY ? '' : channel })}
            />
            {draft.kind === 'text_length' && (
              <>
                <Choice
                  label="Attribute"
                  items={prose.map(a => ({ value: a.id, label: a.label }))}
                  value={draft.attributeId}
                  onChange={attributeId => change({ attributeId })}
                />
                <NumberField
                  label="At least"
                  min={1}
                  step={1}
                  value={draft.min}
                  onValueChange={min => change({ min })}
                />
                <NumberField
                  label="At most"
                  min={1}
                  step={1}
                  value={draft.max}
                  onValueChange={max => change({ max })}
                />
                <Choice
                  label="Counted in"
                  items={[
                    { value: 'words', label: 'Words' },
                    { value: 'characters', label: 'Characters' }
                  ]}
                  value={draft.unit}
                  onChange={unit => change({ unit: unit as 'words' | 'characters' })}
                />
              </>
            )}
            {draft.kind === 'image_count' && (
              <>
                <NumberField
                  label="Images at least"
                  min={1}
                  step={1}
                  value={draft.min ?? 1}
                  onValueChange={min => change({ min })}
                />
                <Choice
                  label="Role"
                  items={[
                    { value: EVERY, label: 'Any role' },
                    ...(roles.data ?? []).map(r => ({ value: r.code, label: r.label }))
                  ]}
                  value={draft.roleCode === '' ? EVERY : draft.roleCode}
                  onChange={role => change({ roleCode: role === EVERY ? '' : role })}
                />
              </>
            )}
            {draft.kind === 'spelling' && (
              <Fieldset>
                <FieldsetLegend>Attributes</FieldsetLegend>
                <FieldDescription>
                  Choose none to check every localizable text. Only localizable texts are checked.
                </FieldDescription>
                {prose
                  .filter(attribute => attribute.localizable)
                  .map(attribute => (
                    <Checkbox
                      key={attribute.id}
                      checked={draft.attributeIds.includes(attribute.id)}
                      onCheckedChange={checked =>
                        change({
                          attributeIds: checked
                            ? [...draft.attributeIds, attribute.id]
                            : draft.attributeIds.filter(id => id !== attribute.id)
                        })
                      }
                    >
                      {attribute.label}
                    </Checkbox>
                  ))}
              </Fieldset>
            )}
            <NumberField
              label="Weight"
              min={1}
              max={100}
              step={1}
              value={draft.weight}
              onValueChange={weight => change({ weight })}
            />
            {save.error && (
              <p className={dialogStyles.error} role="alert">
                {errorMessage(save.error)}
              </p>
            )}
          </DialogBody>
          <DialogActions>
            <Button type="button" variant="ghost" tone="neutral" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={input === null || save.isPending}>
              {save.isPending ? 'Saving…' : 'Save'}
            </Button>
          </DialogActions>
        </DialogForm>
      </DialogContent>
    </Dialog>
  );
};
