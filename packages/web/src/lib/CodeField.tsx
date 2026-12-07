import { Field, FieldDescription, FieldLabel } from '@hyllahq/components/Field';
import { Input } from '@hyllahq/components/Input';
import { useState } from 'react';
import { codeFromLabel } from '../attributes/attributeDraft';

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
  onChange
}: {
  code: string;
  locked: boolean;
  onChange: (code: string) => void;
}) => (
  <Field>
    <FieldLabel>Code</FieldLabel>
    <Input
      required
      readOnly={locked}
      pattern="[a-z][a-z0-9_]*"
      maxLength={64}
      value={code}
      onChange={event => onChange(event.target.value)}
    />
    <FieldDescription>
      {locked
        ? 'The code cannot be changed.'
        : 'Suggested from the name, and permanent once created.'}
    </FieldDescription>
  </Field>
);
