import { t } from '../i18n/i18n';
import type { Locale } from '@hyllahq/api-types/localesContract';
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
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useId, useState } from 'react';
import dialogStyles from '../attributes/AttributeDialog.module.css';
import { errorMessage } from '../attributes/attributeQueries';
import { api } from '../lib/apiClient';
import { fallbackCandidates, localeCodeProblem } from './localeDraft';
import styles from './LocalesPage.module.css';
import { useWorkspaceId } from '../workspaces/currentWorkspace';

/** Creates a locale, or changes the label, fallback and translation review of an existing one. */
export const LocaleDialog = ({
  locale,
  locales,
  defaultFallback,
  onClose
}: {
  /** Null to create a new locale */
  locale: Locale | null;
  locales: Locale[];
  defaultFallback?: string;
  onClose: () => void;
}) => {
  const workspace = useWorkspaceId();
  const fallbackId = useId();
  const queryClient = useQueryClient();
  const [code, setCode] = useState(locale?.code ?? '');
  const [label, setLabel] = useState(locale?.label ?? '');
  const [fallback, setFallback] = useState(
    locale ? (locale.fallback_code ?? '') : (defaultFallback ?? '')
  );
  const [review, setReview] = useState(locale?.review_translations ?? false);
  const [error, setError] = useState<unknown>(null);
  const problem = locale ? null : localeCodeProblem(code);
  const candidates = fallbackCandidates(locales, locale?.code ?? '');

  const save = useMutation({
    mutationFn: async () => {
      const fallback_code = fallback === '' ? null : fallback;
      if (locale) {
        await api.locales.update({
          workspace,
          locale: locale.code,
          label,
          fallback_code,
          review_translations: review
        });
        return;
      }
      await api.locales.create({
        workspace,
        code,
        label,
        fallback_code,
        review_translations: review
      });
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['locales'] });
      // The first language becomes that of the names of the data model
      if (locales.length === 0) await queryClient.invalidateQueries();
      onClose();
    },
    onError: setError
  });

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    save.mutate();
  };

  return (
    <Dialog open onOpenChange={open => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{locale ? locale.label : t('locales.addLanguage')}</DialogTitle>
          <DialogDescription>
            {locale ? t('locales.theCodeCannotChangeTo') : t('locales.aLocaleIsALanguage')}
          </DialogDescription>
        </DialogHeader>
        <DialogForm onSubmit={submit}>
          <DialogBody>
            {!locale && (
              <Field>
                <FieldLabel>{t('locales.codeForExampleSvSe')}</FieldLabel>
                <Input required value={code} onChange={event => setCode(event.target.value)} />
              </Field>
            )}
            <Field>
              <FieldLabel>{t('common.name')}</FieldLabel>
              <Input required value={label} onChange={event => setLabel(event.target.value)} />
            </Field>
            <Field>
              <FieldLabel htmlFor={fallbackId}>
                {t('locales.fallbackTriedWhenThisLocale')}
              </FieldLabel>
              <select
                id={fallbackId}
                className={styles.select}
                value={fallback}
                onChange={event => setFallback(event.target.value)}
              >
                <option value="">{t('common.none')}</option>
                {candidates.map(candidate => (
                  <option key={candidate.code} value={candidate.code}>
                    {candidate.label} ({candidate.code})
                  </option>
                ))}
              </select>
            </Field>
            <Checkbox checked={review} onCheckedChange={setReview}>
              {t('locales.reviewTranslations')}
            </Checkbox>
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
                save.isPending ||
                label.trim() === '' ||
                (!locale && code === '') ||
                problem !== null
              }
            >
              {locale ? t('common.save') : t('common.create')}
            </DialogConfirm>
          </DialogActions>
        </DialogForm>
      </DialogContent>
    </Dialog>
  );
};
