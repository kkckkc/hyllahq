import type { ReactNode } from 'react';
import styles from './ClassificationPanel.module.css';

export const AlertIcon = () => (
  <svg
    width="14"
    height="14"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    aria-hidden="true"
  >
    <circle cx="12" cy="12" r="10" />
    <path d="M12 8v4" />
    <path d="M12 16h.01" />
  </svg>
);

/** A card of the Classification tab: icon, title, count and the actions of the section. */
export const ClassificationSection = ({
  id,
  icon,
  title,
  count,
  actions,
  children
}: {
  id: string;
  icon: ReactNode;
  title: string;
  count: string;
  actions?: ReactNode;
  children: ReactNode;
}) => (
  <section aria-labelledby={id} className={styles.card}>
    <div className={styles.head}>
      <span className={styles.headIcon}>{icon}</span>
      <h2 id={id} className={styles.title}>
        {title}
      </h2>
      <span className={styles.count}>{count}</span>
      <span className={styles.spacer} />
      {actions}
    </div>
    {children}
  </section>
);

/** A message under the title of a section, with a way to try again. */
export const ErrorBanner = ({
  message,
  actionLabel,
  onAction
}: {
  message: string;
  actionLabel?: string;
  onAction?: () => void;
}) => (
  <div role="alert" className={styles.banner}>
    <span className={styles.bannerIcon}>
      <AlertIcon />
    </span>
    {message}
    {actionLabel && onAction && (
      <button type="button" className={styles.bannerAction} onClick={onAction}>
        {actionLabel}
      </button>
    )}
  </div>
);

/** The singular or plural form with the number, e.g. `1 category` or `3 categories`. */
export const countLabel = (count: number, one: string, many: string) =>
  count === 1 ? `1 ${one}` : `${count} ${many}`;

const stroke = {
  width: 15,
  height: 15,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.75,
  strokeLinecap: 'round' as const
};

export const CategoriesIcon = () => (
  <svg {...stroke} aria-hidden="true">
    <path d="M21 12h-8" />
    <path d="M21 6H8" />
    <path d="M21 18h-8" />
    <path d="M3 6v4c0 1.1.9 2 2 2h3" />
    <path d="M3 10v6c0 1.1.9 2 2 2h3" />
  </svg>
);

export const CatalogsIcon = () => (
  <svg {...stroke} aria-hidden="true">
    <path d="m12 3 9 5-9 5-9-5 9-5Z" />
    <path d="m3 13 9 5 9-5" />
  </svg>
);

export const RelationsIcon = () => (
  <svg {...stroke} aria-hidden="true">
    <circle cx="6" cy="6" r="3" />
    <circle cx="18" cy="18" r="3" />
    <path d="M8.6 8.6 15.4 15.4" />
    <circle cx="18" cy="6" r="3" />
    <path d="M9 6h6" />
  </svg>
);

export const IdentifiersIcon = () => (
  <svg {...stroke} aria-hidden="true">
    <path d="M4 9h16" />
    <path d="M4 15h16" />
    <path d="M10 3 8 21" />
    <path d="M16 3l-2 18" />
  </svg>
);

export const SearchIcon = () => (
  <svg {...stroke} width={14} height={14} strokeWidth={2} aria-hidden="true">
    <circle cx="11" cy="11" r="8" />
    <path d="m21 21-4.3-4.3" />
  </svg>
);
