import type { EntityTypeIconId } from '@hyllahq/api-types/entityTypeIcons';
import styles from './EntityTypesPage.module.css';

const paths: Record<EntityTypeIconId, string> = {
  box: 'M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z M3.27 6.96 12 12.01l8.73-5.05 M12 22.08V12',
  tag: 'M3 3h7l11 11-7 7L3 10V3z M7.5 7.5h.01',
  layers: 'm12 3 9 5-9 5-9-5 9-5z M3 12l9 5 9-5 M3 16l9 5 9-5',
  barcode: 'M3 5v14 M6 5v14 M10 5v14 M12 5v14 M16 5v14 M19 5v14 M21 5v14',
  basket: 'M3 10h18l-2 10H5L3 10z M8 10l4-6 4 6 M10 14v2 M14 14v2',
  bag: 'M5 8h14l2 13H3L5 8z M9 9V6a3 3 0 0 1 6 0v3',
  cart: 'M2 3h3l3 13h11 M6 6h15l-2 7H8 M9 20h.01 M18 20h.01',
  warehouse: 'M3 21V8l9-5 9 5v13H3z M7 21V11h10v10 M7 15h10 M7 18h10',
  truck:
    'M2 5h13v12H2z M15 9h4l3 4v4h-7 M8 17a2 2 0 1 1-4 0 2 2 0 0 1 4 0z M20 17a2 2 0 1 1-4 0 2 2 0 0 1 4 0z',
  clipboard: 'M9 5H5v16h14V5h-4 M9 3h6v4H9z M8 12h8 M8 16h6',
  grid: 'M4 4h6v6H4z M14 4h6v6h-6z M4 14h6v6H4z M14 14h6v6h-6z',
  folder: 'M3 6h7l2 3h9v10H3z',
  file: 'M6 3h8l4 4v14H6z M14 3v5h4 M9 12h6 M9 16h6',
  book: 'M12 6C9 4 6 4 3 5v14c3-1 6-1 9 1 3-2 6-2 9-1V5c-3-1-6-1-9 1v14',
  image: 'M3 3h18v18H3z M8 8h.01 M3 17l5-5 4 4 4-5 5 6',
  palette:
    'M12 3a9 9 0 1 0 0 18h1a2 2 0 0 0 1-3.7c-1-.7-.5-2.3.8-2.3H18a3 3 0 0 0 3-3 9 9 0 0 0-9-9z M7 12h.01 M9 8h.01 M13 7h.01 M17 10h.01',
  shirt: 'M8 4 3 7l2 5 3-1v9h8v-9l3 1 2-5-5-3a4 4 0 0 1-8 0z',
  shoe: 'M3 16v-5l4 2 3-6 4 4 6 2 1 3v2H3v-2z M3 16h18 M12 11l-2 2 M15 12l-2 2',
  watch: 'M9 6l1-4h4l1 4 M9 18l1 4h4l1-4 M18 12a6 6 0 1 1-12 0 6 6 0 0 1 12 0z M12 9v3l2 1',
  laptop: 'M5 16V5h14v11 M5 16l-3 3v1h20v-1l-3-3H5z',
  phone: 'M7 3h10v18H7z M11 17h2',
  wrench: 'M21 5l-4 4-2-2 4-4a6 6 0 0 0-8 7l-7 7a2 2 0 0 0 3 3l7-7a6 6 0 0 0 7-8z',
  chair: 'M6 13V4h10v9 M5 13h14v4H5z M6 17v4 M18 17v4',
  lamp: 'M8 3h8l4 10H4L8 3z M12 13v8 M8 21h8 M17 13v3',
  plant:
    'M7 14h10l-2 7H9l-2-7z M12 14V8 M12 10C7 10 5 7 5 4c4 0 7 2 7 6z M12 9c0-4 3-6 7-6 0 4-3 6-7 6z',
  leaf: 'M20 3C10 3 5 7 5 13a6 6 0 0 0 6 6c6 0 9-6 9-16z M3 21l11-11',
  bottle: 'M10 3h4v5l3 3v9a1 1 0 0 1-1 1H8a1 1 0 0 1-1-1v-9l3-3V3z M7 13h10 M7 17h10',
  flask: 'M9 3h6 M10 3v7l-5 8a2 2 0 0 0 2 3h10a2 2 0 0 0 2-3l-5-8V3 M8 15h8',
  gem: 'M7 4h10l5 6-10 11L2 10l5-6z M2 10h20 M10 4l-2 6 4 11 4-11-2-6',
  ruler: 'm3 16 13-13 5 5-13 13-5-5z M7 12l2 2 M10 9l2 2 M13 6l2 2'
};

export const EntityTypeIcon = ({ icon }: { icon: EntityTypeIconId | null }) => {
  const id = icon ?? 'box';
  return (
    <svg
      className={styles.typeIcon}
      data-icon={id}
      aria-hidden="true"
      width="15"
      height="15"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={paths[id]} />
    </svg>
  );
};
