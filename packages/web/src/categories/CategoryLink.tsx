import { Link } from '@tanstack/react-router';
import { type ReactNode, useEffect, useRef } from 'react';
import { secondaryLinkClass } from '../routes/SecondaryLayout';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import styles from './CategoriesLayout.module.css';

/** The link to a category in the sidebar tree. The selected one is scrolled into view. */
export const CategoryLink = ({
  treeCode,
  categoryId,
  selected,
  children
}: {
  treeCode: string;
  categoryId: string;
  selected: boolean;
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
    >
      {children}
    </Link>
  );
};
