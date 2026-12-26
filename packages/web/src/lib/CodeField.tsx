import { t } from '../i18n/i18n';
import { Field, FieldDescription, FieldLabel } from '@hyllahq/components/Field';
import { Input } from '@hyllahq/components/Input';
import { useState } from 'react';
import { codeFromLabel } from '@hyllahq/api-types/codeFromLabel';

/**
 * The code of a new item: suggested from its name until the user types one. An existing item
 * keeps its code, which cannot change.
 */
export const useCodeDraft = (label: string, existing?: string) => {
  const [typed, setTyped] = useState<string | null>(null);
  return {
    code: existing ?? typed ?? codeFromLabel(label),
    setCode: setTyped,
    locked: existing !== undefined
  };
};

export const CodeField = ({
  code,
  locked,
  pattern = '[a-z][a-z0-9_]*',
  maxLength = 64,
  lockedHint = true,
  onChange
}: {
  code: string;
  locked: boolean;
  /** What a code can be, when not the usual */
  pattern?: string;
  maxLength?: number;
  /** Whether to say that a locked code cannot be changed */
  lockedHint?: boolean;
  onChange: (code: string) => void;
}) => (
  <Field>
    <FieldLabel>{t('common.code')}</FieldLabel>
    <Input
      required
      readOnly={locked}
      pattern={pattern}
      maxLength={maxLength}
      value={code}
      onChange={event => onChange(event.target.value)}
    />
    {(!locked || lockedHint) && (
      <FieldDescription>
        {locked ? t('lib.theCodeCannotBeChanged') : t('lib.suggestedFromTheNameAnd')}
      </FieldDescription>
    )}
  </Field>
);
