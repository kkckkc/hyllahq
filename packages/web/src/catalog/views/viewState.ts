import type { SavedView } from '@hyllahq/api-types/savedViewsContract';
import type { CatalogSearch } from '../CatalogPage';
import { filterOf, searchOf } from '../searchFilter';

/** The list's URL when a view is opened. */
export const viewSearch = (view: SavedView): CatalogSearch => ({
  ...searchOf(view.query, view.columns),
  view: view.id
});

const sorted = (filter: object) =>
  JSON.stringify(Object.entries(filter).sort(([a], [b]) => a.localeCompare(b)));

/** Whether the list is narrowed to the same as the view, whatever columns it shows. */
export const matchesView = (search: CatalogSearch, view: SavedView) =>
  sorted(filterOf(search)) === sorted(view.query);

/** Whether the list shows something else than the view saved. */
export const differsFromView = (search: CatalogSearch, view: SavedView) =>
  !matchesView(search, view) ||
  JSON.stringify(search.columns ?? null) !== JSON.stringify(view.columns);
