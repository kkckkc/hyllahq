import {
  IDENTIFIER_TYPE_CODE,
  type IdentifierFormat,
  type IdentifierType,
  identifierFormats
} from '@hyllahq/api-types/identifierTypes';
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

export const identifierFormatLabel = (format: IdentifierFormat) =>
  t(`entities.identifierFormats.${format}`);

/** Adds an identifier type to the draft of an entity type, or changes the label and format of one. */
export const IdentifierTypeDialog = ({
  identifierType,
  takenCodes,
  onSubmit,
  onClose
}: {
  /** Null to add one */
  identifierType: IdentifierType | null;
  /** The codes the entity type has already */
  takenCodes: readonly string[];
  onSubmit: (identifierType: IdentifierType) => void;
  onClose: () => void;
}) => {
  const [label, setLabel] = useState(identifierType?.label ?? '');
  const [format, setFormat] = useState<IdentifierFormat>(identifierType?.format ?? 'text');
  const draft = useCodeDraft(label);
  const code = identifierType?.code ?? draft.code;
  const formats = identifierFormats.map(value => ({ value, label: identifierFormatLabel(value) }));

  const taken = !identifierType && takenCodes.includes(code);

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    onSubmit({ code, label: label.trim(), format });
    onClose();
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
            {taken && (
              <p className={dialogStyles.error} role="alert">
                {t('entities.identifierTypeCodeTaken', { code })}
              </p>
            )}
          </DialogBody>
          <DialogActions>
            <DialogCancel onClick={onClose}>{t('common.cancel')}</DialogCancel>
            <DialogConfirm
              type="submit"
              disabled={label.trim() === '' || !IDENTIFIER_TYPE_CODE.test(code) || taken}
            >
              {identifierType ? t('common.change') : t('common.add')}
            </DialogConfirm>
          </DialogActions>
        </DialogForm>
      </DialogContent>
    </Dialog>
  );
};
