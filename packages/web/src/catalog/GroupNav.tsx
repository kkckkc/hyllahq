import { t } from '../i18n/i18n';
import type { Attribute } from '@hyllahq/api-types/attributesContract';
import { useEffect, useRef, useState } from 'react';
import styles from './EntityDetailPage.module.css';

const GROUP_PREFIX = 'group-';
const SCROLL_LIMIT_MS = 1000;
/** Kept above a field that is scrolled to, so that it does not touch the edge. */
const FIELD_MARGIN = 16;

/** The element id of an attribute group section, for the navigation to scroll to. */
export const groupElementId = (groupId: string) => `${GROUP_PREFIX}${groupId}`;

/**
 * Tracks which group is nearest the top of the scrolling area. Pass `setMainElement` as the ref of
 * that area.
 */
export const useActiveGroup = (sections: { id: string }[]) => {
  const [activeGroup, setActiveGroup] = useState<string | null>(null);
  const [mainElement, setMainElement] = useState<HTMLElement | null>(null);
  // Set while a click scrolls to a group, so the groups passed on the way do not take over
  const scrolling = useRef(false);

  useEffect(() => {
    if (sections.length === 0 || !mainElement) return;
    const visible = new Set<string>();
    const observer = new IntersectionObserver(
      entries => {
        for (const entry of entries) {
          const id = entry.target.id.replace(GROUP_PREFIX, '');
          if (entry.isIntersecting) visible.add(id);
          else visible.delete(id);
        }
        const first = sections.find(section => visible.has(section.id));
        if (first && !scrolling.current) setActiveGroup(first.id);
      },
      { root: mainElement, rootMargin: '0px 0px -65% 0px' }
    );
    for (const section of sections) {
      const element = document.getElementById(groupElementId(section.id));
      if (element) observer.observe(element);
    }
    return () => observer.disconnect();
  }, [sections, mainElement]);

  /** Scrolls to a group, or to the field of one of its attributes. */
  const goToGroup = (id: string, attributeId?: string) => {
    setActiveGroup(id);
    const group = document.getElementById(groupElementId(id));
    const field =
      attributeId === undefined
        ? null
        : group?.querySelector(`[data-attribute="${CSS.escape(attributeId)}"]`);
    const target = field ?? group;
    if (!target || !mainElement) return;
    // Scroll only the main area; scrollIntoView would also scroll the ancestors (the whole page).
    const top =
      target.getBoundingClientRect().top -
      mainElement.getBoundingClientRect().top +
      mainElement.scrollTop -
      (field ? FIELD_MARGIN : 0);
    scrolling.current = true;
    const done = () => {
      scrolling.current = false;
      mainElement.removeEventListener('scrollend', done);
      window.clearTimeout(timer);
    };
    // Browsers without `scrollend` get a time limit instead
    const timer = window.setTimeout(done, SCROLL_LIMIT_MS);
    mainElement.addEventListener('scrollend', done);
    mainElement.scrollTo({ top, behavior: 'smooth' });
  };

  return { activeGroup, setMainElement, goToGroup, canScroll: mainElement !== null };
};

/** The attribute groups of a record, with how many of their attributes have a value. */
export const GroupNav = ({
  sections,
  active,
  isFilled,
  onSelect
}: {
  sections: { id: string; label: string; attributes: Attribute[] }[];
  active: string | null;
  isFilled: (attribute: Attribute) => boolean;
  onSelect: (id: string) => void;
}) => (
  <nav aria-label={t('common.attributeGroups')} className={styles.groups}>
    <span className={styles.eyebrow}>{t('common.attributeGroups')}</span>
    {sections.map(section => {
      const done = section.attributes.filter(isFilled).length;
      return (
        <button
          key={section.id}
          type="button"
          className={styles.group}
          aria-current={(active ?? sections[0]?.id) === section.id ? 'true' : undefined}
          onClick={() => onSelect(section.id)}
        >
          <span>{section.label}</span>
          <span className={styles.count} data-complete={done === section.attributes.length}>
            {done} / {section.attributes.length}
          </span>
        </button>
      );
    })}
  </nav>
);
