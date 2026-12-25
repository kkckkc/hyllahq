import type { ReactNode } from 'react';

/** `grid` is the size of the drawing; the stroke is scaled to look the same on either. */
const Icon = ({ children, grid = 16 }: { children: ReactNode; grid?: 16 | 24 }) => (
  <svg
    aria-hidden="true"
    width="1em"
    height="1em"
    viewBox={`0 0 ${grid} ${grid}`}
    fill="none"
    stroke="currentColor"
    strokeWidth={grid === 24 ? 3 : 2}
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    {children}
  </svg>
);

export const CheckIcon = () => (
  <Icon>
    <path d="M3 8.5 6.5 12 13 4.5" />
  </Icon>
);

export const MinusIcon = () => (
  <Icon>
    <path d="M3.5 8h9" />
  </Icon>
);

export const PlusIcon = () => (
  <Icon>
    <path d="M3.5 8h9M8 3.5v9" />
  </Icon>
);

export const CloseIcon = () => (
  <Icon>
    <path d="m4 4 8 8M12 4l-8 8" />
  </Icon>
);

export const FilterIcon = () => (
  <Icon>
    <path d="M2 4h12M4 8h8M6.5 12h3" />
  </Icon>
);

/** A panel docked at the start of the screen */
export const SidebarIcon = () => (
  <Icon>
    <rect x="2" y="3" width="12" height="10" rx="1.5" />
    <path d="M6 3v10" />
  </Icon>
);

export const ColumnsIcon = () => (
  <Icon>
    <rect x="2" y="3" width="12" height="10" rx="1.5" />
    <path d="M6 3v10M10 3v10" />
  </Icon>
);

export const ChevronDownIcon = () => (
  <Icon>
    <path d="m4 6 4 4 4-4" />
  </Icon>
);

export const ChevronRightIcon = () => (
  <Icon>
    <path d="m6 4 4 4-4 4" />
  </Icon>
);

export const ChevronLeftIcon = () => (
  <Icon>
    <path d="m10 4-4 4 4 4" />
  </Icon>
);

export const TrashIcon = () => (
  <Icon>
    <path d="M2.5 4.5h11M6 4.5V3h4v1.5M4 4.5l.6 8.5h6.8l.6-8.5M6.5 7v4M9.5 7v4" />
  </Icon>
);

/** Tabler Icons "link-off" (MIT) */
export const LinkOffIcon = () => (
  <Icon grid={24}>
    <path d="M9 15l3 -3m2 -2l1 -1" />
    <path d="M11 6l.463 -.536a5 5 0 0 1 7.071 7.072l-.534 .464" />
    <path d="M3 3l18 18" />
    <path d="M13 18l-.397 .534a5.068 5.068 0 0 1 -7.127 0a4.972 4.972 0 0 1 0 -7.071l.524 -.463" />
  </Icon>
);

export const MoreIcon = () => (
  <Icon>
    <circle cx="3.5" cy="8" r="0.5" />
    <circle cx="8" cy="8" r="0.5" />
    <circle cx="12.5" cy="8" r="0.5" />
  </Icon>
);

export const SearchIcon = () => (
  <Icon>
    <circle cx="7" cy="7" r="4.5" />
    <path d="m10.5 10.5 3 3" />
  </Icon>
);

export const SparkleIcon = () => (
  <Icon>
    <path d="M7 2l1.4 3.6L12 7 8.4 8.4 7 12 5.6 8.4 2 7l3.6-1.4z" />
    <path d="M12.5 10.5v3M11 12h3" />
  </Icon>
);

export const RefreshIcon = () => (
  <Icon>
    <path d="M13 8a5 5 0 1 1-1.5-3.5" />
    <path d="M13 2.5v3h-3" />
  </Icon>
);

export const CommentIcon = () => (
  <Icon>
    <path d="M13.5 7.5a5 5 0 0 1-7.2 4.5l-3.3 1.1 1.1-3.1A5 5 0 1 1 13.5 7.5z" />
  </Icon>
);
