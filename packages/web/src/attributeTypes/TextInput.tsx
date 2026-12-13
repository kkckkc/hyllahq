import { Input } from '@hyllahq/components/Input';
import type { InputProps } from './widget';

/** One line of text, for the types whose value is typed as a string. */
export const TextInput = ({
  attribute,
  draft,
  disabled,
  lang,
  onChange,
  type = 'text',
  inputMode,
  maxLength,
  placeholder
}: InputProps & {
  type?: 'text' | 'date';
  inputMode?: 'decimal' | undefined;
  maxLength?: number | undefined;
  placeholder?: string;
}) =>
  draft.kind !== 'text' ? null : (
    <Input
      type={type}
      inputMode={inputMode}
      maxLength={maxLength}
      placeholder={placeholder}
      lang={lang}
      // A code or a web address is in no language
      spellCheck={attribute.type === 'text' && attribute.config.format === undefined}
      aria-label={attribute.label}
      disabled={disabled}
      value={draft.text}
      onChange={event => onChange({ kind: 'text', text: event.target.value })}
    />
  );
