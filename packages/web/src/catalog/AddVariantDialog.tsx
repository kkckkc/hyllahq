import { t } from '../i18n/i18n';
import type { Attribute } from '@hyllahq/api-types/attributesContract';
import type { VariantDefinition } from '@hyllahq/api-types/variantDefinitionsContract';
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
import { Select, SelectContent, SelectItem, SelectTrigger } from '@hyllahq/components/Select';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import dialogStyles from '../attributes/AttributeDialog.module.css';
import { errorMessage } from '../attributes/attributeQueries';
import { api } from '../lib/apiClient';
import { axisOptions } from './variantTree';
import { ValueInput } from './ValueInput';
import { type ValueDraft, changeFromDraft, draftFromValue } from './valueDraft';
import { useWorkspaceId } from '../workspaces/currentWorkspace';

/**
 * Creates a variant under a record by choosing the values of the axes of the next level. Axes that
 * are already decided, as by a cell of the matrix, can be passed in `preset`.
 */
export const AddVariantDialog = ({
  entityTypeId,
  parentId,
  parentLevel,
  definition,
  attributes,
  preset,
  onClose,
  onCreated
}: {
  entityTypeId: string;
  parentId: string;
  /** 0 for the root, whose children are the first level */
  parentLevel: number;
  definition: VariantDefinition;
  attributes: Attribute[];
  preset: Record<string, string>;
  onClose: () => void;
  onCreated: (id: string) => void;
}) => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  const axes = (definition.levels[parentLevel]?.axes ?? [])
    .map(id => attributes.find(attribute => attribute.id === id))
    .filter((attribute): attribute is Attribute => attribute !== undefined);
  const [drafts, setDrafts] = useState<Record<string, ValueDraft>>(() =>
    Object.fromEntries(axes.map(axis => [axis.id, draftFromValue(axis, preset[axis.id])] as const))
  );
  const settings = useQuery({
    queryKey: ['entities', 'assortment', workspace, parentId],
    queryFn: () => api.assortment.settings({ workspace, id: parentId })
  });
  const [catalogCodes, setCatalogCodes] = useState<string[]>([]);
  const [error, setError] = useState<unknown>(null);

  const create = useMutation({
    mutationFn: () => {
      const axis_values: Record<string, unknown> = {};
      for (const axis of axes) {
        const change = changeFromDraft(axis, drafts[axis.id]!);
        if (change.action === 'set') axis_values[axis.id] = change.value;
      }
      return api.entities.create({
        workspace,
        entity_type_id: entityTypeId,
        parent_id: parentId,
        axis_values,
        catalog_codes: catalogCodes
      });
    },
    onSuccess: async created => {
      await queryClient.invalidateQueries({ queryKey: ['entities'] });
      onCreated(created.id);
    },
    onError: setError
  });

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);
    create.mutate();
  };

  return (
    <Dialog open onOpenChange={open => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('catalog.addVariant')}</DialogTitle>
          <DialogDescription>{t('catalog.theValuesThatTellThis')}</DialogDescription>
        </DialogHeader>
        <DialogForm onSubmit={submit}>
          <DialogBody>
            {axes.length === 0 && <p>{t('catalog.thisLevelHasNoAxes')}</p>}
            {axes.map(axis => {
              const options = axisOptions(axis);
              const draft = drafts[axis.id]!;
              return (
                <Field key={axis.id}>
                  <FieldLabel>{axis.label}</FieldLabel>
                  {options && draft.kind === 'text' ? (
                    <Select
                      items={options.map(option => ({
                        value: option.code,
                        label: option.label
                      }))}
                      value={draft.text === '' ? null : draft.text}
                      onValueChange={value =>
                        setDrafts(current => ({
                          ...current,
                          [axis.id]: { kind: 'text', text: String(value) }
                        }))
                      }
                    >
                      <SelectTrigger aria-label={axis.label} />
                      <SelectContent>
                        {options.map(option => (
                          <SelectItem key={option.code} value={option.code}>
                            {option.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  ) : (
                    <ValueInput
                      attribute={axis}
                      draft={draft}
                      disabled={false}
                      onChange={next =>
                        setDrafts(current => ({
                          ...current,
                          [axis.id]: next
                        }))
                      }
                    />
                  )}
                </Field>
              );
            })}
            {(settings.data ?? []).some(catalog => catalog.editable) && (
              <Field>
                <FieldLabel>{t('catalog.assortmentExplicitCatalogs')}</FieldLabel>
                {(settings.data ?? [])
                  .filter(catalog => catalog.editable)
                  .map(catalog => (
                    <label key={catalog.code}>
                      <input
                        type="checkbox"
                        checked={catalogCodes.includes(catalog.code)}
                        onChange={event =>
                          setCatalogCodes(current =>
                            event.target.checked
                              ? [...current, catalog.code]
                              : current.filter(code => code !== catalog.code)
                          )
                        }
                      />
                      {catalog.label}
                    </label>
                  ))}
              </Field>
            )}
            {error !== null && (
              <p className={dialogStyles.error} role="alert">
                {errorMessage(error)}
              </p>
            )}
          </DialogBody>
          <DialogActions>
            <Button type="button" variant="ghost" tone="neutral" onClick={onClose}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" disabled={create.isPending || axes.length === 0}>
              {create.isPending ? t('common.adding') : t('catalog.addVariant')}
            </Button>
          </DialogActions>
        </DialogForm>
      </DialogContent>
    </Dialog>
  );
};
