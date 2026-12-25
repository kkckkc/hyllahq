import { Button } from '@hyllahq/components/Button';
import { CloseIcon, FilterIcon, SidebarIcon } from '@hyllahq/components/icons';
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from '@hyllahq/components/Popover';
import { type ReactNode, type RefObject, useEffect, useRef, useState } from 'react';
import { t } from '../i18n/i18n';
import styles from './DockableFilters.module.css';
import { useStored } from './stored';

/**
 * Where the filters of a list are: in a popup behind a button, or docked as a sidebar. Docked or not
 * is remembered in the browser under the key; another key starts with the popup closed.
 */
export const useDockableFilters = (key: string, readDocked: (key: string) => boolean) => {
  const [docked, setDocked] = useStored(key, readDocked);
  const [openFor, setOpenFor] = useState<string | null>(null);
  // Docking and hiding take away the button that was pressed, so the keyboard goes on from the one
  // that takes its place
  const takesFocus = useRef(false);
  const move = (next: boolean) => {
    takesFocus.current = true;
    setOpenFor(null);
    setDocked(next);
  };
  return {
    docked,
    popupOpen: openFor === key,
    setPopupOpen: (open: boolean) => setOpenFor(open ? key : null),
    dock: () => move(true),
    undock: () => move(false),
    takesFocus
  };
};

type DockableFilters = ReturnType<typeof useDockableFilters>;

type FiltersProps = {
  filters: DockableFilters;
  /** Whether there is anything to clear */
  canClear: boolean;
  onClear: () => void;
  children: ReactNode;
};

const useFocusAfterMove = (
  takesFocus: RefObject<boolean>,
  button: RefObject<HTMLButtonElement | null>
) =>
  useEffect(() => {
    if (!takesFocus.current) return;
    takesFocus.current = false;
    button.current?.focus();
  }, [takesFocus, button]);

const ClearFilters = ({ canClear, onClear }: Pick<FiltersProps, 'canClear' | 'onClear'>) => (
  <button type="button" className={styles.clear} disabled={!canClear} onClick={onClear}>
    {t('common.clearFilters')}
  </button>
);

/** The button that opens the filters in a popup, for while they are not docked. */
export const FiltersButton = ({
  filters,
  count,
  canClear,
  onClear,
  children
}: FiltersProps & {
  /** How many filters are set */
  count: number;
}) => {
  const button = useRef<HTMLButtonElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  useFocusAfterMove(filters.takesFocus, button);
  const onOpenChange = (open: boolean) => {
    // Fields apply what was typed when they are left, which closing with Escape does not do by itself
    const active = document.activeElement;
    if (!open && active instanceof HTMLElement && popup.current?.contains(active)) active.blur();
    filters.setPopupOpen(open);
  };
  return (
    <Popover open={filters.popupOpen} onOpenChange={onOpenChange}>
      <PopoverTrigger ref={button} render={<Button variant="outline" tone="neutral" />}>
        <FilterIcon />
        {t('catalog.filters')}
        {count > 0 && <span className={styles.badge}>{count}</span>}
      </PopoverTrigger>
      <PopoverContent ref={popup} size="lg" align="start" className={styles.popup}>
        <div className={styles.head}>
          <PopoverTitle className={styles.title}>{t('catalog.filters')}</PopoverTitle>
          <ClearFilters canClear={canClear} onClear={onClear} />
          <button
            type="button"
            className={styles.move}
            aria-label={t('catalog.dockFilters')}
            title={t('catalog.dockFilters')}
            onClick={filters.dock}
          >
            <SidebarIcon />
          </button>
        </div>
        <div className={styles.popupBody}>{children}</div>
      </PopoverContent>
    </Popover>
  );
};

/** The docked filters, beside the list. */
export const FiltersSidebar = ({
  filters,
  canClear,
  onClear,
  className,
  children
}: FiltersProps & {
  /** Its place in the layout of the page */
  className: string | undefined;
}) => {
  const button = useRef<HTMLButtonElement>(null);
  useFocusAfterMove(filters.takesFocus, button);
  return (
    <aside aria-label={t('catalog.filters')} className={className}>
      <div className={styles.head}>
        <span className={styles.title}>{t('catalog.filters')}</span>
        <ClearFilters canClear={canClear} onClear={onClear} />
        <button
          ref={button}
          type="button"
          className={styles.move}
          aria-label={t('catalog.hideFilters')}
          title={t('catalog.hideFilters')}
          onClick={filters.undock}
        >
          <CloseIcon />
        </button>
      </div>
      {children}
    </aside>
  );
};
