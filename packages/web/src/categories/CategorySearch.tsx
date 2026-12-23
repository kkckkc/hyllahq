import { Input } from '@hyllahq/components/Input';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { type KeyboardEvent, type MouseEvent, type ReactNode, useRef, useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { t } from '../i18n/i18n';
import { secondaryLinkClass } from '../routes/SecondaryLayout';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import styles from './CategoriesLayout.module.css';
import { categorySearchQuery } from './categoryQueries';
import { searchTree } from './categoryTreeDraft';

/** The most that the server returns */
const LIMIT = 100;

/**
 * A field that finds categories of a tree. While it holds text, the matches and the categories
 * above them are shown in place of `children`, the whole tree.
 */
export const CategorySearch = ({
  treeCode,
  children
}: {
  treeCode: string;
  children: ReactNode;
}) => {
  const workspace = useWorkspaceId();
  const navigate = useNavigate();
  const [text, setText] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const results = useRef<HTMLDivElement>(null);
  const query = text.trim();
  const searching = query !== '';
  const found = useQuery({
    ...categorySearchQuery(workspace, treeCode, query, LIMIT),
    enabled: searching,
    placeholderData: keepPreviousData
  });
  // What was found for the text as it is now, rather than for what it was before
  const current = searching && !found.isPlaceholderData ? found.data : undefined;

  const clear = () => {
    setText('');
    input.current?.focus();
  };

  const moveFocus = (event: KeyboardEvent, step: 1 | -1) => {
    event.preventDefault();
    const stops: (HTMLElement | null)[] = [
      input.current,
      ...(results.current?.querySelectorAll('a') ?? [])
    ];
    const from = stops.indexOf(document.activeElement as HTMLElement | null);
    stops[from + step]?.focus();
  };

  const onKeyDown = (event: KeyboardEvent) => {
    // The key belongs to an input method; Safari only tells by the key code
    if (event.nativeEvent.isComposing || event.keyCode === 229 || !searching) return;
    if (event.key === 'ArrowDown') moveFocus(event, 1);
    else if (event.key === 'ArrowUp') moveFocus(event, -1);
    else if (event.key === 'Escape') {
      event.preventDefault();
      clear();
    }
  };

  const onInputKeyDown = (event: KeyboardEvent) => {
    onKeyDown(event);
    if (event.key !== 'Enter' || event.nativeEvent.isComposing || event.keyCode === 229) return;
    const best = current?.[0];
    if (!best) return;
    clear();
    void navigate({
      to: '/$workspace/category-trees/$treeCode/$categoryId',
      params: { workspace, treeCode, categoryId: best.id }
    });
  };

  const onChoose = (event: MouseEvent) => {
    // Opened in another tab or window, so the search goes on here
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    clear();
  };

  const status =
    current?.length === 0
      ? t('categories.noCategoriesMatch')
      : current?.length === LIMIT
        ? t('categories.firstMatches', { total: LIMIT })
        : '';

  return (
    <>
      <div className={styles.search}>
        <Input
          ref={input}
          type="search"
          size="sm"
          autoComplete="off"
          maxLength={200}
          aria-label={t('categories.findCategory')}
          placeholder={t('categories.findCategory')}
          value={text}
          onChange={event => setText(event.target.value)}
          onKeyDown={onInputKeyDown}
        />
      </div>
      <p role="status" className={styles.status}>
        {status}
      </p>
      {searching && found.error && (
        <p role="alert" className={styles.status}>
          {errorMessage(found.error)}
        </p>
      )}
      {searching && (
        <div ref={results} className={styles.tree}>
          {searchTree(found.data ?? []).map(({ category, depth }) => (
            <div
              key={category.id}
              className={styles.node}
              style={{ paddingLeft: `${depth * 0.875}rem` }}
            >
              <Link
                to="/$workspace/category-trees/$treeCode/$categoryId"
                params={{ workspace, treeCode, categoryId: category.id }}
                className={`${secondaryLinkClass} ${styles.link}`}
                data-ancestor={category.match ? undefined : true}
                onClick={onChoose}
                onKeyDown={onKeyDown}
              >
                {category.label}
              </Link>
            </div>
          ))}
        </div>
      )}
      {/* Kept while searching, so that it stays opened and collapsed as it was */}
      <div className={styles.tree} hidden={searching}>
        {children}
      </div>
    </>
  );
};
