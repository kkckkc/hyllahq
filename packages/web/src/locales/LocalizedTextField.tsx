import type { Labels } from '@hyllahq/api-types/modelLabels';
import { Field, FieldDescription, FieldLabel } from '@hyllahq/components/Field';
import { Input } from '@hyllahq/components/Input';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { errorMessage } from '../attributes/attributeQueries';
import { t } from '../i18n/i18n';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { mainName, nameDiffers, withName } from './labelsDraft';
import { LocaleBadges } from './LocaleBadges';
import { localesQuery } from './localeQueries';
import { LocalizedTextDialog } from './LocalizedTextDialog';
import styles from './LocalizedTextField.module.css';

/**
 * A text in the languages of the workspace, one at a time, with a badge for each language to switch
 * to it and one that opens them all below each other. It only reports what is typed, so that the form around it saves every language at once.
 * The text in the model language is required, and is what shows where there is no translation.
 */
export const LocalizedTextField = ({
  label,
  value,
  saved,
  initialLocale,
  disabled = false,
  onChange
}: {
  label: string;
  /** The text by locale; see `namesOf` */
  value: Labels;
  /** What is stored, to mark the languages that differ from it */
  saved: Labels;
  /** The language it opens on; the model language when left out */
  initialLocale?: string | undefined;
  disabled?: boolean;
  onChange: (value: Labels) => void;
}) => {
  const locales = useQuery(localesQuery(useWorkspaceId()));
  const [chosen, setChosen] = useState<string | null>(initialLocale ?? null);
  const [showingAll, setShowingAll] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  const modelLanguage = locales.data?.find(locale => locale.is_model_language)?.code ?? null;
  const codes = (locales.data ?? []).filter(locale => locale.enabled).map(locale => locale.code);
  const current = chosen !== null && codes.includes(chosen) ? chosen : modelLanguage;
  const main = mainName(value, modelLanguage);
  const text = current === null ? main : (value[current] ?? '');
  const translating = current !== modelLanguage;
  const missing = locales.data !== undefined && main.trim() === '';

  // Keeps the form from being submitted while the required text, in another language, is missing
  const problem =
    translating && missing ? t('locales.nameRequiredIn', { locale: modelLanguage }) : '';
  useEffect(() => input.current?.setCustomValidity(problem));

  const show = (code: string | null) => {
    flushSync(() => setChosen(code));
    input.current?.focus();
  };

  return (
    <>
      <Field disabled={disabled || !locales.data}>
        <FieldLabel>{label}</FieldLabel>
        <Input
          ref={input}
          required={!translating}
          lang={current ?? undefined}
          value={text}
          placeholder={translating ? main : undefined}
          onChange={event => onChange(withName(value, current, event.target.value))}
          onInvalid={event => {
            if (!translating) return;
            event.preventDefault();
            show(modelLanguage);
          }}
        />
        {codes.length > 1 && current !== null && (
          <>
            <LocaleBadges
              codes={codes}
              has={code => (value[code] ?? '').trim() !== ''}
              current={current}
              changed={code => nameDiffers(saved, value, code)}
              onSelect={show}
              onShowAll={() => setShowingAll(true)}
            />
            {problem !== '' && (
              <FieldDescription className={styles.problem}>{problem}</FieldDescription>
            )}
          </>
        )}
        {locales.error && (
          <p className={styles.problem} role="alert">
            {errorMessage(locales.error)}
          </p>
        )}
      </Field>
      {showingAll && locales.data && (
        <LocalizedTextDialog
          label={label}
          value={value}
          locales={locales.data.filter(locale => locale.enabled)}
          disabled={disabled}
          onDone={onChange}
          onClose={() => setShowingAll(false)}
        />
      )}
    </>
  );
};
