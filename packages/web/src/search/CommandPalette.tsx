import { t } from '../i18n/i18n';
import type { QuickSearchItem } from '@hyllahq/api-types/entitiesContract';
import { isSearchable, MIN_SEARCH_LENGTH } from '@hyllahq/api-types/recordBasics';
import { authorizeSomewhere } from '@hyllahq/api-types/permissions';
import {
  CommandPalette as Palette,
  type CommandPaletteGroup,
  type CommandPaletteItem
} from '@hyllahq/components/CommandPalette';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { useSignOut } from '../auth/useSignOut';
import { workspacesQuery } from '../auth/workspaceAccess';
import { entityTypesQuery } from '../entities/entityTypeQueries';
import { api } from '../lib/apiClient';
import { visiblePages } from '../navigation/pages';
import { useNavContext } from '../navigation/useNavContext';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { paletteActions } from './actions';
import { filterByText, parsePaletteQuery } from './paletteItems';
import { useQuickSearch } from './quickSearchQueries';

/** The most saved views, and pages, listed for a query. */
const GROUP_LIMIT = 8;

const describeRecord = ({ entity_type_label, variant, identifier, match }: QuickSearchItem) =>
  [
    variant ? t('search.variantOf', { type: entity_type_label }) : entity_type_label,
    // Not twice when it is what matched
    ...(identifier === undefined || identifier === match.text ? [] : [identifier]),
    `${match.label}: ${match.text}${match.locale ? ` (${match.locale})` : ''}`
  ].join(' · ');

/**
 * Jumps to records, saved views, pages and actions. Mounted only while open, so that it starts
 * empty and asks for nothing while closed.
 */
export const CommandPalette = ({ onClose }: { onClose: () => void }) => {
  const [query, setQuery] = useState('');
  const { actionsOnly, text } = parsePaletteQuery(query);

  const workspace = useWorkspaceId();
  const navigate = useNavigate();
  const signOut = useSignOut();
  const context = useNavContext();
  const canView = context.access !== undefined && authorizeSomewhere(context.access, 'data.view');
  const entityTypes = useQuery(entityTypesQuery(workspace)).data ?? [];
  const workspaces = useQuery(workspacesQuery).data ?? [];
  const views = useQuery({
    queryKey: ['saved-views', workspace, 'all'],
    queryFn: () => api.savedViews.list({ workspace }),
    enabled: canView
  });
  const records = useQuickSearch(workspace, text, canView && !actionsOnly);

  const viewItems: CommandPaletteItem[] = filterByText(
    (views.data ?? []).map(view => ({ ...view, label: view.name })),
    text
  )
    .slice(0, GROUP_LIMIT)
    .map(view => ({
      id: `view:${view.id}`,
      label: view.name,
      description: [
        entityTypes.find(type => type.id === view.entity_type_id)?.label,
        view.owned ? t('search.yourView') : t('search.byOwner', { owner: view.owner_name })
      ]
        .filter(Boolean)
        .join(' · '),
      mark: '★',
      tone: 'view',
      onSelect: () =>
        void navigate({ to: '/$workspace/views/$viewId', params: { workspace, viewId: view.id } })
    }));

  const recordItems: CommandPaletteItem[] = records.items.map(item => ({
    id: `record:${item.id}`,
    label: item.title,
    description: describeRecord(item),
    mark: item.entity_type_label.charAt(0).toLocaleUpperCase(),
    tone: 'record',
    onSelect: () =>
      void navigate({
        to: '/$workspace/catalog/$entityTypeId/$entityId',
        params: { workspace, entityTypeId: item.entity_type_id, entityId: item.id }
      })
  }));

  // The record list matches products, not their variants, but shows all that match. Listed
  // last, so that Enter opens a page or action the text names rather than a search for it
  const listItems: CommandPaletteItem[] =
    canView && isSearchable(text)
      ? entityTypes.map(type => ({
          id: `list:${type.id}`,
          label: t('search.searchAllRecordsFor', {
            toLocaleLowerCase: type.label.toLocaleLowerCase(),
            text
          }),
          mark: '→',
          onSelect: () =>
            void navigate({
              to: '/$workspace/catalog/$entityTypeId',
              params: { workspace, entityTypeId: type.id },
              search: { q: text }
            })
        }))
      : [];

  const pageItems: CommandPaletteItem[] = filterByText(
    [
      ...entityTypes.map(type => ({
        id: `type:${type.id}`,
        label: type.label,
        keywords: t('search.keywordsList'),
        open: () =>
          void navigate({
            to: '/$workspace/catalog/$entityTypeId',
            params: { workspace, entityTypeId: type.id },
            search: {}
          })
      })),
      ...visiblePages(context).map(page => ({
        id: `page:${page.id}`,
        label:
          page.section === 'settings' ? t('search.settings', { page: page.label }) : page.label,
        keywords: 'keywords' in page ? page.keywords : undefined,
        open: () => void navigate({ to: page.to, params: { workspace }, search: {} })
      }))
    ],
    text
  )
    .slice(0, text === '' ? undefined : GROUP_LIMIT)
    .map(({ id, label, open }) => ({
      id,
      label,
      mark: '→',
      tone: 'page',
      onSelect: open
    }));

  const actionItems: CommandPaletteItem[] = filterByText(
    paletteActions({
      context,
      workspace,
      workspaces,
      entityTypes,
      navigate,
      signOut: () => void signOut()
    }),
    text
  ).map(action => ({
    id: action.id,
    label: action.label,
    mark: '>',
    tone: 'action',
    onSelect: action.run
  }));

  const groups: CommandPaletteGroup[] = (
    actionsOnly
      ? [{ title: t('common.actions'), items: actionItems }]
      : [
          { title: t('common.savedViews'), items: viewItems },
          { title: t('common.records'), items: recordItems },
          { title: t('search.goTo'), items: pageItems },
          { title: t('common.actions'), items: actionItems },
          { title: t('search.recordLists'), items: listItems }
        ]
  ).filter(group => group.items.length > 0);

  const status = () => {
    if (records.failed) return t('search.searchFailed');
    if (records.searching) return t('search.searching');
    if (canView && !actionsOnly && text !== '' && !isSearchable(text)) {
      return t('search.typeAtLeast', { min: MIN_SEARCH_LENGTH });
    }
    if (groups.every(group => group.title === t('search.recordLists')))
      return t('search.noMatches');
    if (records.more) return t('search.moreMatch');
    return null;
  };

  return (
    <Palette
      open
      onOpenChange={open => {
        if (!open) onClose();
      }}
      query={query}
      onQueryChange={setQuery}
      groups={groups}
      placeholder={t('search.searchRecordsViewsSettingsOr')}
      status={status()}
      note={canView ? t('search.searchesAllLanguages') : undefined}
    />
  );
};
