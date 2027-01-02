/** What the address of the overview says: the measure and the entity type shown. */
export type DataQualitySearch = {
  /** The required values are left out */
  view?: 'score';
  type?: string;
};

export const dataQualitySearch = (search: Record<string, unknown>): DataQualitySearch => {
  const { view, type } = search;
  return {
    ...(view === 'score' ? { view } : {}),
    ...(typeof type === 'string' && type !== '' ? { type } : {})
  };
};
