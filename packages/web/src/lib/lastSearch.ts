const keyOf = (page: string) => `hyllahq.lastSearch.${page}`;

/** Keeps what the address of a page says, such as the tab, for the way back to it in this window. */
export const rememberSearch = (page: string, search: Record<string, unknown>) => {
  try {
    sessionStorage.setItem(keyOf(page), JSON.stringify(search));
  } catch {
    // Without storage the way back is to the page as it opens
  }
};

/** What was last kept for the page; null when it has not been open in this window. */
export const lastSearch = (page: string): Record<string, unknown> | null => {
  try {
    const kept: unknown = JSON.parse(sessionStorage.getItem(keyOf(page)) ?? 'null');
    return typeof kept === 'object' && kept !== null && !Array.isArray(kept)
      ? (kept as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
};
