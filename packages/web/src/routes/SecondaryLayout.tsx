import { Outlet } from '@tanstack/react-router';
import { type CSSProperties, type ReactNode, useId } from 'react';
import styles from './SecondaryLayout.module.css';
import sidebarStyles from './Sidebar.module.css';

/** The class of a link in a secondary sidebar, the same as in the main one. */
export const secondaryLinkClass = sidebarStyles['link'];

/** A secondary sidebar listing `children` (links), with the selected page beside it. */
export const SecondaryLayout = ({
  label,
  action,
  header,
  width,
  children
}: {
  label: string;
  /** A control at the end of the heading, such as a button */
  action?: ReactNode;
  /** Replaces the heading, for example with a dropdown */
  header?: ReactNode;
  /** Width of the sidebar as a CSS length. Defaults to the usual width. */
  width?: string;
  children: ReactNode;
}) => (
  <div
    className={styles.layout}
    style={width ? ({ '--secondary-width': width } as CSSProperties) : undefined}
  >
    <nav aria-label={label} className={styles.nav}>
      {header ?? (
        <div className={styles.head}>
          <span className={styles.label}>{label}</span>
          {action}
        </div>
      )}
      {children}
    </nav>
    <div className={styles.content}>
      <Outlet />
    </div>
  </div>
);

/** Entries of a secondary sidebar under a heading of their own, each in an `li`. */
export const SecondaryGroup = ({ label, children }: { label: string; children: ReactNode }) => {
  const id = useId();
  return (
    <div className={styles.group}>
      <span id={id} className={`${styles.label} ${styles.groupLabel}`}>
        {label}
      </span>
      <ul aria-labelledby={id} className={styles.entries}>
        {children}
      </ul>
    </div>
  );
};

/** The entries below an entry of a secondary sidebar, indented under it. */
export const SecondaryChildren = ({ children }: { children: ReactNode }) => (
  <div className={styles.children}>{children}</div>
);

/** A dimmed figure at the end of an entry, such as a number of items. */
export const SecondaryCount = ({ children }: { children: ReactNode }) => (
  <span className={styles.count}>{children}</span>
);
