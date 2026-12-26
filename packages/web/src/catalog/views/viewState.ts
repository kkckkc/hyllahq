import type { SavedView } from '@hyllahq/api-types/savedViewsContract';
import type { CatalogSearch } from '../catalogSearch';
import { recordSearchOf, sameRecordSearch, searchOf } from '../searchFilter';

/** The list's URL when a view is opened. */
export const viewSearch = (view: SavedView): CatalogSearch => ({
  ...searchOf(view),
  ...(view.columns === null ? {} : { columns: view.columns }),
  view: view.id
});

/** Whether the list is narrowed to the same as the view, whatever columns it shows. */
export const matchesView = (search: CatalogSearch, view: SavedView) =>
  sameRecordSearch(recordSearchOf(search), view);

/** Whether the list shows something else than the view saved. */
export const differsFromView = (search: CatalogSearch, view: SavedView) =>
  !matchesView(search, view) ||
  JSON.stringify(search.columns ?? null) !== JSON.stringify(view.columns);
