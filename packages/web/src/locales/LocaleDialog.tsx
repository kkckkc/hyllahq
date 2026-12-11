import type { Locale } from '@hyllahq/api-types/localesContract';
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
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import dialogStyles from '../attributes/AttributeDialog.module.css';
import { errorMessage } from '../attributes/attributeQueries';
import { api } from '../lib/apiClient';
import { fallbackCandidates, localeCodeProblem } from './localeDraft';
import styles from './LocalesPage.module.css';
import { useWorkspaceId } from '../workspaces/currentWorkspace';

/** Creates a locale, or changes the label and fallback of an existing one. */
export const LocaleDialog = ({
  locale,
  locales,
  onClose
}: {
  /** Null to create a new locale */
  locale: Locale | null;
  locales: Locale[];
  onClose: () => void;
}) => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  const [code, setCode] = useState(locale?.code ?? '');
  const [label, setLabel] = useState(locale?.label ?? '');
  const [fallback, setFallback] = useState(locale?.fallback_code ?? '');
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
          fallback_code
        });
        return;
      }
      await api.locales.create({ workspace, code, label, fallback_code });
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['locales'] });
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
          <DialogTitle>{locale ? locale.label : 'Add language'}</DialogTitle>
          <DialogDescription>
            {locale
              ? 'The code cannot change. To use another code, delete the locale while nothing uses it and create it again.'
              : 'A locale is a language or regional variant that values can be written in, such as en or sv-SE.'}
          </DialogDescription>
        </DialogHeader>
        <DialogForm onSubmit={submit}>
          <DialogBody>
            {!locale && (
              <Field>
                <FieldLabel>Code (for example sv-SE), permanent once created</FieldLabel>
                <Input required value={code} onChange={event => setCode(event.target.value)} />
              </Field>
            )}
            <Field>
              <FieldLabel>Name</FieldLabel>
              <Input required value={label} onChange={event => setLabel(event.target.value)} />
            </Field>
            <Field>
              <FieldLabel>Fallback, tried when this locale has no value</FieldLabel>
              <select
                className={styles.select}
                value={fallback}
                onChange={event => setFallback(event.target.value)}
              >
                <option value="">None</option>
                {candidates.map(candidate => (
                  <option key={candidate.code} value={candidate.code}>
                    {candidate.label} ({candidate.code})
                  </option>
                ))}
              </select>
            </Field>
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
                save.isPending ||
                label.trim() === '' ||
                (!locale && code === '') ||
                problem !== null
              }
            >
              {locale ? 'Save' : 'Create'}
            </Button>
          </DialogActions>
        </DialogForm>
      </DialogContent>
    </Dialog>
  );
};
