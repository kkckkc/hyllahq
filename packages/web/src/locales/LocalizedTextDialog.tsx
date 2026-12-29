import type { Locale } from '@hyllahq/api-types/localesContract';
import type { Labels } from '@hyllahq/api-types/modelLabels';
import {
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogForm,
  DialogHeader,
  DialogTitle
} from '@hyllahq/components/Dialog';
import { DialogCancel, DialogConfirm } from '@hyllahq/components/DialogButtons';
import { Field, FieldLabel } from '@hyllahq/components/Field';
import { Input } from '@hyllahq/components/Input';
import { type FormEvent, useState } from 'react';
import { t } from '../i18n/i18n';
import styles from './LocalizedTextDialog.module.css';
import { withName } from './labelsDraft';

/**
 * A text in every language, below each other. What is typed is handed over with Done, for the form
 * it belongs to to save.
 */
export const LocalizedTextDialog = ({
  label,
  value,
  locales,
  disabled,
  onDone,
  onClose
}: {
  label: string;
  value: Labels;
  locales: readonly Locale[];
  /** The texts can only be read */
  disabled: boolean;
  onDone: (value: Labels) => void;
  onClose: () => void;
}) => {
  const [texts, setTexts] = useState(value);
  const main = locales.find(locale => locale.is_model_language);
  const ordered = [...(main ? [main] : []), ...locales.filter(locale => locale !== main)];

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    onDone(texts);
    onClose();
  };

  return (
    <Dialog open onOpenChange={open => !open && onClose()}>
      {/* React passes a submit on to the form that the field is in, also one that is refused here */}
      <DialogContent onSubmit={event => event.stopPropagation()}>
        <DialogHeader>
          <DialogTitle>{t('locales.inAllLanguages', { field: label })}</DialogTitle>
        </DialogHeader>
        <DialogForm onSubmit={submit}>
          <DialogBody>
            {ordered.map(locale => (
              <Field key={locale.code} disabled={disabled}>
                <FieldLabel>
                  {locale.label} <span className={styles.code}>{locale.code}</span>
                </FieldLabel>
                <Input
                  lang={locale.code}
                  required={locale === main}
                  value={texts[locale.code] ?? ''}
                  placeholder={locale === main || !main ? undefined : (texts[main.code] ?? '')}
                  onChange={event => setTexts(withName(texts, locale.code, event.target.value))}
                />
              </Field>
            ))}
          </DialogBody>
          <DialogActions>
            {disabled ? (
              <DialogConfirm onClick={onClose}>{t('common.close')}</DialogConfirm>
            ) : (
              <>
                <DialogCancel onClick={onClose}>{t('common.cancel')}</DialogCancel>
                <DialogConfirm type="submit">{t('common.done')}</DialogConfirm>
              </>
            )}
          </DialogActions>
        </DialogForm>
      </DialogContent>
    </Dialog>
  );
};
