import {
  IDENTIFIER_TYPE_CODE,
  type IdentifierFormat,
  type IdentifierType,
  identifierFormats
} from '@hyllahq/api-types/identifierTypes';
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
import { Input } from '@hyllahq/components/Input';
import { Select, SelectContent, SelectItem, SelectTrigger } from '@hyllahq/components/Select';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import dialogStyles from '../attributes/AttributeDialog.module.css';
import { errorMessage } from '../attributes/attributeQueries';
import { t } from '../i18n/i18n';
import { api } from '../lib/apiClient';
import { CodeField, useCodeDraft } from '../lib/CodeField';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { entityTypesQuery } from './entityTypeQueries';

export const identifierFormatLabel = (format: IdentifierFormat) =>
  t(`entities.identifierFormats.${format}`);

/** Adds an identifier type to an entity type, or changes the label and format of one. */
export const IdentifierTypeDialog = ({
  entityTypeId,
  identifierType,
  onClose
}: {
  entityTypeId: string;
  /** Null to add one */
  identifierType: IdentifierType | null;
  onClose: () => void;
}) => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  const [label, setLabel] = useState(identifierType?.label ?? '');
  const [format, setFormat] = useState<IdentifierFormat>(identifierType?.format ?? 'text');
  const draft = useCodeDraft(label);
  const code = identifierType?.code ?? draft.code;
  const formats = identifierFormats.map(value => ({ value, label: identifierFormatLabel(value) }));

  const save = useMutation({
    mutationFn: () => {
      const input = { workspace, entity_type_id: entityTypeId, code, label: label.trim(), format };
      return identifierType ? api.identifierTypes.update(input) : api.identifierTypes.create(input);
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: entityTypesQuery(workspace).queryKey });
      onClose();
    }
  });

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    save.mutate();
  };

  return (
    <Dialog open onOpenChange={open => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {identifierType
              ? t('entities.changeIdentifierType', { label: identifierType.label })
              : t('entities.newIdentifierType')}
          </DialogTitle>
          <DialogDescription>{t('entities.identifierFormatHint')}</DialogDescription>
        </DialogHeader>
        <DialogForm onSubmit={submit}>
          <DialogBody>
            <Field>
              <FieldLabel>{t('common.name')}</FieldLabel>
              <Input required value={label} onChange={event => setLabel(event.target.value)} />
            </Field>
            {!identifierType && (
              <CodeField
                code={code}
                locked={draft.locked}
                pattern={IDENTIFIER_TYPE_CODE.source}
                onChange={draft.setCode}
              />
            )}
            <Field>
              <FieldLabel>{t('common.format')}</FieldLabel>
              <Select
                items={formats}
                value={format}
                onValueChange={next => setFormat(next as IdentifierFormat)}
              >
                <SelectTrigger aria-label={t('common.format')} />
                <SelectContent>
                  {formats.map(item => (
                    <SelectItem key={item.value} value={item.value}>
                      {item.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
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
            <Button
              type="submit"
              disabled={save.isPending || label.trim() === '' || !IDENTIFIER_TYPE_CODE.test(code)}
            >
              {save.isPending ? t('common.saving') : t('common.save')}
            </Button>
          </DialogActions>
        </DialogForm>
      </DialogContent>
    </Dialog>
  );
};
