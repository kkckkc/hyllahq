import { criterionKindLabel } from '../i18n/labels';
import { t } from '../i18n/i18n';
import { findAttributeType } from '@hyllahq/api-types/attributeTypes/registry';
import { criterionKinds, type CriterionKind } from '@hyllahq/api-types/quality';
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
  get completeness() {
    return t('quality.hintCompleteness');
  },
  get text_length() {
    return t('quality.hintTextLength');
  },
  get image_count() {
    return t('quality.hintImageCount');
  },
  get spelling() {
    return t('quality.hintSpelling');
  },
  get rule_warnings() {
    return t('quality.hintRuleWarnings');
  },
  get translations_current() {
    return t('quality.hintTranslationsCurrent');
  }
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
          <DialogTitle>
            {criterion ? t('quality.changeCriterion') : t('quality.newCriterion')}
          </DialogTitle>
          <DialogDescription>{hints[draft.kind]}</DialogDescription>
        </DialogHeader>
        <DialogForm onSubmit={submit}>
          <DialogBody>
            <Choice
              label={t('quality.criterion')}
              items={criterionKinds.map(kind => ({
                value: kind,
                label: criterionKindLabel(kind)
              }))}
              value={draft.kind}
              onChange={kind => change({ kind: kind as CriterionKind, min: null, max: null })}
            />
            <Choice
              label={t('common.channel')}
              items={[
                { value: EVERY, label: t('quality.everyChannel') },
                ...(channels.data ?? []).map(c => ({ value: c.code, label: c.label }))
              ]}
              value={draft.channel === '' ? EVERY : draft.channel}
              onChange={channel => change({ channel: channel === EVERY ? '' : channel })}
            />
            {draft.kind === 'text_length' && (
              <>
                <Choice
                  label={t('common.attribute')}
                  items={prose.map(a => ({ value: a.id, label: a.label }))}
                  value={draft.attributeId}
                  onChange={attributeId => change({ attributeId })}
                />
                <NumberField
                  label={t('quality.atLeast')}
                  min={1}
                  step={1}
                  value={draft.min}
                  onValueChange={min => change({ min })}
                />
                <NumberField
                  label={t('quality.atMost')}
                  min={1}
                  step={1}
                  value={draft.max}
                  onValueChange={max => change({ max })}
                />
                <Choice
                  label={t('quality.countedIn')}
                  items={[
                    { value: 'words', label: t('quality.words') },
                    { value: 'characters', label: t('quality.characters') }
                  ]}
                  value={draft.unit}
                  onChange={unit => change({ unit: unit as 'words' | 'characters' })}
                />
              </>
            )}
            {draft.kind === 'image_count' && (
              <>
                <NumberField
                  label={t('quality.imagesAtLeast')}
                  min={1}
                  step={1}
                  value={draft.min ?? 1}
                  onValueChange={min => change({ min })}
                />
                <Choice
                  label={t('common.role')}
                  items={[
                    { value: EVERY, label: t('quality.anyRole') },
                    ...(roles.data ?? []).map(r => ({ value: r.code, label: r.label }))
                  ]}
                  value={draft.roleCode === '' ? EVERY : draft.roleCode}
                  onChange={role => change({ roleCode: role === EVERY ? '' : role })}
                />
              </>
            )}
            {draft.kind === 'spelling' && (
              <Fieldset>
                <FieldsetLegend>{t('common.attributes')}</FieldsetLegend>
                <FieldDescription>{t('quality.chooseNoneToCheckEvery')}</FieldDescription>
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
              label={t('quality.weight')}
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
              {t('common.cancel')}
            </Button>
            <Button type="submit" disabled={input === null || save.isPending}>
              {save.isPending ? t('common.saving') : t('common.save')}
            </Button>
          </DialogActions>
        </DialogForm>
      </DialogContent>
    </Dialog>
  );
};
