import { Button } from '@hyllahq/components/Button';
import { useQuery } from '@tanstack/react-query';
import { type KeyboardEvent, type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { t } from '../i18n/i18n';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import styles from './Comments.module.css';
import { type CommentMessage, mentionableQuery } from './commentQueries';
import { insertMention, mentionedIn, mentionQuery } from './mentionText';

const MAX_SUGGESTIONS = 8;

/**
 * A text field for a comment. Typing `@` offers the people who can see what is discussed; only
 * those picked from the list are told.
 */
export const CommentComposer = ({
  entityId,
  attributeId,
  locale,
  label,
  heading,
  submitLabel,
  pending,
  error,
  actions,
  focus = false,
  disabled = false,
  onSubmit
}: {
  entityId: string;
  /** Null for a comment on the record itself */
  attributeId: string | null;
  locale: string;
  label: string;
  /** A title above the field */
  heading?: string;
  submitLabel: string;
  pending: boolean;
  error: unknown;
  /** Put the cursor in the field when it appears */
  focus?: boolean;
  /** What is discussed is not chosen yet */
  disabled?: boolean;
  /** More buttons beside the submit button */
  actions?: ReactNode;
  onSubmit: (message: CommentMessage, done: () => void) => void;
}) => {
  const workspace = useWorkspaceId();
  const [text, setText] = useState('');
  const [caret, setCaret] = useState(0);
  const [picked, setPicked] = useState<{ id: string; name: string }[]>([]);
  const [active, setActive] = useState(0);
  const [dismissed, setDismissed] = useState<number | null>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const nextCaret = useRef<number | null>(null);
  const listId = useId();

  useEffect(() => {
    if (focus) field.current?.focus();
  }, [focus]);

  const typed = mentionQuery(text, caret);
  const people = useQuery({
    ...mentionableQuery(workspace, entityId, attributeId, locale),
    enabled: typed !== null
  });
  const suggestions =
    typed === null || typed.start === dismissed
      ? []
      : (people.data ?? [])
          .filter(person => person.name.toLowerCase().includes(typed.query.toLowerCase()))
          .slice(0, MAX_SUGGESTIONS);
  const selected = Math.min(active, suggestions.length - 1);

  useEffect(() => {
    if (nextCaret.current === null) return;
    field.current?.focus();
    field.current?.setSelectionRange(nextCaret.current, nextCaret.current);
    nextCaret.current = null;
  });

  const pick = (person: { id: string; name: string }) => {
    if (typed === null) return;
    const next = insertMention(text, typed.start, caret, person.name);
    setText(next.text);
    setCaret(next.caret);
    nextCaret.current = next.caret;
    setPicked(current => [...current, person]);
    setDismissed(typed.start);
    setActive(0);
  };

  const submit = () => {
    const body = text.trim();
    if (body === '' || pending || disabled) return;
    onSubmit({ body, mentions: mentionedIn(body, picked) }, () => {
      setText('');
      setCaret(0);
      setPicked([]);
      setDismissed(null);
    });
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (suggestions.length > 0) {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        const step = event.key === 'ArrowDown' ? 1 : -1;
        setActive((selected + step + suggestions.length) % suggestions.length);
        return;
      }
      if (event.key === 'Enter' || event.key === 'Tab') {
        event.preventDefault();
        pick(suggestions[selected]!);
        return;
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        setDismissed(typed!.start);
        return;
      }
    }
    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      submit();
    }
  };

  return (
    <form
      className={styles.composer}
      onSubmit={event => {
        event.preventDefault();
        submit();
      }}
    >
      {heading !== undefined && <h2 className={styles.heading}>{heading}</h2>}
      <textarea
        ref={field}
        className={styles.input}
        rows={2}
        maxLength={4000}
        role="combobox"
        aria-label={label}
        aria-expanded={suggestions.length > 0}
        aria-autocomplete="list"
        aria-controls={suggestions.length > 0 ? listId : undefined}
        aria-activedescendant={suggestions.length > 0 ? `${listId}-${selected}` : undefined}
        placeholder={t('comments.placeholder')}
        value={text}
        onChange={event => {
          setText(event.target.value);
          setCaret(event.target.selectionStart);
        }}
        onSelect={event => setCaret(event.currentTarget.selectionStart)}
        onKeyDown={onKeyDown}
      />
      {suggestions.length > 0 && (
        <div
          id={listId}
          role="listbox"
          aria-label={t('comments.people')}
          className={styles.suggestions}
        >
          {suggestions.map((person, index) => (
            <div
              key={person.id}
              id={`${listId}-${index}`}
              role="option"
              tabIndex={-1}
              aria-selected={index === selected}
              className={styles.suggestion}
              // Before the field loses focus
              onMouseDown={event => {
                event.preventDefault();
                pick(person);
              }}
            >
              {person.name}
            </div>
          ))}
        </div>
      )}
      {error !== null && error !== undefined && <p role="alert">{errorMessage(error)}</p>}
      <div className={styles.buttons}>
        <Button type="submit" size="sm" disabled={pending || disabled}>
          {submitLabel}
        </Button>
        {actions}
      </div>
    </form>
  );
};
