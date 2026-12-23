import { Link } from '@tanstack/react-router';
import { type KeyboardEvent, type ReactNode, useEffect, useRef } from 'react';
import { secondaryLinkClass } from '../routes/SecondaryLayout';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import styles from './CategoriesLayout.module.css';

/** The link to a category in the sidebar tree. The selected one is scrolled into view. */
export const CategoryLink = ({
  treeCode,
  categoryId,
  selected,
  reorder,
  children
}: {
  treeCode: string;
  categoryId: string;
  selected: boolean;
  /** Set when the category can be moved with the keys that the hint describes */
  reorder?: { hintId: string; onKeyDown: (event: KeyboardEvent) => void };
  children: ReactNode;
}) => {
  const workspace = useWorkspaceId();
  const ref = useRef<HTMLAnchorElement>(null);

  useEffect(() => {
    if (selected) ref.current?.scrollIntoView({ block: 'nearest' });
  }, [selected]);

  return (
    <Link
      ref={ref}
      to="/$workspace/category-trees/$treeCode/$categoryId"
      params={{ workspace, treeCode, categoryId }}
      className={`${secondaryLinkClass} ${styles.link}`}
      // The row is dragged, not the address of the link
      draggable={reorder ? false : undefined}
      aria-describedby={reorder?.hintId}
      aria-keyshortcuts={
        reorder ? 'Alt+ArrowUp Alt+ArrowDown Alt+ArrowLeft Alt+ArrowRight' : undefined
      }
      onKeyDown={reorder?.onKeyDown}
    >
      {children}
    </Link>
  );
};
