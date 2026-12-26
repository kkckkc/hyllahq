import type { RelationField } from '@hyllahq/api-types/relationsContract';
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
import { DialogCancel, DialogConfirm } from '@hyllahq/components/DialogButtons';
import { Field, FieldLabel } from '@hyllahq/components/Field';
import { Input } from '@hyllahq/components/Input';
import { Select, SelectContent, SelectItem, SelectTrigger } from '@hyllahq/components/Select';
import { type FormEvent, useState } from 'react';
import dialogStyles from '../attributes/AttributeDialog.module.css';
import { t } from '../i18n/i18n';
import { CodeField, useCodeDraft } from '../lib/CodeField';
import {
  fieldKinds,
  fieldProblem,
  isNumeric,
  kindLabel,
  toField,
  toFieldDraft
} from './relationTypeDraft';

/** Adds an attribute to the draft of a relation type, or changes one. */
export const RelationFieldDialog = ({
  field,
  takenKeys,
  onSubmit,
  onClose
}: {
  /** Null to add one */
  field: RelationField | null;
  /** The codes of the other attributes of the type */
  takenKeys: readonly string[];
  onSubmit: (field: RelationField) => void;
  onClose: () => void;
}) => {
  const [draft, setDraft] = useState(() => toFieldDraft(field));
  // Relations hold their values by the code, so a new name does not change it
  const { code, setCode, locked } = useCodeDraft(draft.label, field?.key);
  const problem = fieldProblem(code, draft, takenKeys);
  const kinds = fieldKinds.map(value => ({ value, label: kindLabel(value) }));

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    // The dialog is inside the form of the relation type, which is not to be saved yet
    event.stopPropagation();
    onSubmit(toField(code, draft));
    onClose();
  };

  return (
    <Dialog open onOpenChange={open => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {field ? t('relations.edit', { type: field.label }) : t('relations.newAttribute')}
          </DialogTitle>
          <DialogDescription>{t('relations.savedWithTheType')}</DialogDescription>
        </DialogHeader>
        <DialogForm onSubmit={submit}>
          <DialogBody>
            <Field>
              <FieldLabel>{t('common.name')}</FieldLabel>
              <Input
                required
                placeholder={t('relations.forExampleQuantity')}
                value={draft.label}
                onChange={event => setDraft({ ...draft, label: event.target.value })}
              />
            </Field>
            {!locked && <CodeField code={code} locked={locked} onChange={setCode} />}
            <Field>
              <FieldLabel>{t('common.type')}</FieldLabel>
              <Select
                items={kinds}
                value={draft.kind}
                onValueChange={kind => kind !== null && setDraft({ ...draft, kind })}
              >
                <SelectTrigger aria-label={t('common.type')} />
                <SelectContent>
                  {kinds.map(kind => (
                    <SelectItem key={kind.value} value={kind.value}>
                      {kind.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            {isNumeric(draft.kind) && (
              <Field>
                <FieldLabel>{t('common.minimum2')}</FieldLabel>
                <Input
                  inputMode="decimal"
                  value={draft.min}
                  onChange={event => setDraft({ ...draft, min: event.target.value })}
                />
              </Field>
            )}
            <Checkbox
              checked={draft.required}
              onCheckedChange={required => setDraft({ ...draft, required })}
            >
              {t('common.required')}
            </Checkbox>
            {problem !== null && (
              <p className={dialogStyles.error} role="alert">
                {problem}
              </p>
            )}
          </DialogBody>
          <DialogActions>
            <DialogCancel onClick={onClose}>{t('common.cancel')}</DialogCancel>
            <DialogConfirm
              type="submit"
              disabled={draft.label.trim() === '' || code === '' || problem !== null}
            >
              {field ? t('common.change') : t('common.add')}
            </DialogConfirm>
          </DialogActions>
        </DialogForm>
      </DialogContent>
    </Dialog>
  );
};
