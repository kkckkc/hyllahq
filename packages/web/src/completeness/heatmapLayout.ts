import { t } from '../i18n/i18n';
/** How close a score is to ready, from the share of required values that are filled. */
export type HeatTier = 'ready' | 'nearly' | 'gaps' | 'blocking';

export const heatTier = (score: number): HeatTier =>
  score >= 95 ? 'ready' : score >= 85 ? 'nearly' : score >= 70 ? 'gaps' : 'blocking';

export const heatTiers: { tier: HeatTier; label: string }[] = [
  {
    tier: 'ready',
    get label() {
      return t('completeness.over95');
    }
  },
  {
    tier: 'nearly',
    get label() {
      return t('completeness.from85');
    }
  },
  {
    tier: 'gaps',
    get label() {
      return t('completeness.from70');
    }
  },
  {
    tier: 'blocking',
    get label() {
      return t('completeness.under70');
    }
  }
];

/** The totals of one row, a family or a category, at a channel and locale. */
export type HeatCell = {
  row_id: string;
  channel: string;
  locale: string;
  entities: number;
  complete: number;
  score: number;
};

export type HeatmapLayout = {
  /** The scored channels in their own order, each with the locales it is scored at. */
  channels: { code: string; label: string; locales: string[] }[];
  /** Each channel and locale, in the order of the cells of a row. */
  columns: { channel: string; channelLabel: string; locale: string }[];
  /** The scored rows in their own order, with how many records are scored. */
  rows: {
    id: string;
    label: string;
    records: number;
    cells: (HeatCell | undefined)[];
  }[];
};

/**
 * Lays out the totals as rows, the families or categories, by channel and locale. Channels and rows
 * with nothing scored are left out; a row without requirements for a channel has no cell there.
 */
export const heatmapLayout = (
  cells: HeatCell[],
  channels: { code: string; label: string }[],
  rows: { id: string; label: string }[]
): HeatmapLayout => {
  const scored = channels
    .map(channel => ({
      ...channel,
      locales: [
        ...new Set(cells.filter(cell => cell.channel === channel.code).map(cell => cell.locale))
      ].toSorted()
    }))
    .filter(channel => channel.locales.length > 0);
  const columns = scored.flatMap(channel =>
    channel.locales.map(locale => ({
      channel: channel.code,
      channelLabel: channel.label,
      locale
    }))
  );
  const laidOut = rows.flatMap(row => {
    const own = cells.filter(cell => cell.row_id === row.id);
    if (own.length === 0) return [];
    return [
      {
        id: row.id,
        label: row.label,
        records: Math.max(...own.map(cell => cell.entities)),
        cells: columns.map(column =>
          own.find(cell => cell.channel === column.channel && cell.locale === column.locale)
        )
      }
    ];
  });
  return { channels: scored, columns, rows: laidOut };
};
