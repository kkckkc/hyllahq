import { type GlossaryTerm, MAX_GLOSSARY_TERM_LENGTH } from '@hyllahq/api-types/glossaryContract';
import type { Locale } from '@hyllahq/api-types/localesContract';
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
import { Field, FieldLabel } from '@hyllahq/components/Field';
import { Input } from '@hyllahq/components/Input';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import dialogStyles from '../attributes/AttributeDialog.module.css';
import { errorMessage } from '../attributes/attributeQueries';
import { t } from '../i18n/i18n';
import { api } from '../lib/apiClient';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import styles from './GlossaryPage.module.css';

/** Adds a term to the glossary, or changes one. */
export const GlossaryDialog = ({
  term,
  locales,
  onClose
}: {
  /** Null to add a term */
  term: GlossaryTerm | null;
  locales: Locale[];
  onClose: () => void;
}) => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  // Only languages with a source are translated into
  const targets = locales.filter(
    locale => locale.fallback_code !== null || locale.code === term?.locale
  );
  const [locale, setLocale] = useState(term?.locale ?? targets[0]?.code ?? '');
  const [source, setSource] = useState(term?.term ?? '');
  const [translation, setTranslation] = useState(term?.translation ?? '');
  const [keep, setKeep] = useState(term !== null && term.translation === null);
  // A term for every language can only be left untranslated
  const untranslated = keep || locale === '';

  const save = useMutation({
    mutationFn: () => {
      const input = {
        workspace,
        locale,
        term: source,
        translation: untranslated ? null : translation
      };
      return term ? api.glossary.update({ ...input, id: term.id }) : api.glossary.create(input);
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['glossary'] });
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
          <DialogTitle>{term ? t('glossary.editTerm') : t('glossary.addTerm')}</DialogTitle>
          <DialogDescription>{t('glossary.dialogHelp')}</DialogDescription>
        </DialogHeader>
        <DialogForm onSubmit={submit}>
          <DialogBody>
            <Field>
              <FieldLabel>{t('glossary.language')}</FieldLabel>
              <select
                aria-label={t('glossary.language')}
                className={styles.select}
                value={locale}
                onChange={event => setLocale(event.target.value)}
              >
                <option value="">{t('glossary.everyLanguage')}</option>
                {targets.map(candidate => (
                  <option key={candidate.code} value={candidate.code}>
                    {candidate.label} ({candidate.code})
                  </option>
                ))}
              </select>
            </Field>
            <Field>
              <FieldLabel>{t('glossary.term')}</FieldLabel>
              <Input
                required
                maxLength={MAX_GLOSSARY_TERM_LENGTH}
                value={source}
                onChange={event => setSource(event.target.value)}
              />
            </Field>
            <Checkbox checked={untranslated} disabled={locale === ''} onCheckedChange={setKeep}>
              {t('glossary.keepAsIs')}
            </Checkbox>
            {!untranslated && (
              <Field>
                <FieldLabel>{t('glossary.translation')}</FieldLabel>
                <Input
                  required
                  maxLength={MAX_GLOSSARY_TERM_LENGTH}
                  value={translation}
                  onChange={event => setTranslation(event.target.value)}
                />
              </Field>
            )}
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
              disabled={
                save.isPending ||
                source.trim() === '' ||
                (!untranslated && translation.trim() === '')
              }
            >
              {term ? t('common.save') : t('common.create')}
            </Button>
          </DialogActions>
        </DialogForm>
      </DialogContent>
    </Dialog>
  );
};
