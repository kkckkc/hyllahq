import { t } from '../i18n/i18n';
import { authorize, authorizeSomewhere } from '@hyllahq/api-types/permissions';
import type { EntityType } from '@hyllahq/api-types/entityTypesContract';
import type { Workspace } from '@hyllahq/api-types/workspacesContract';
import { setThemePreference } from '@hyllahq/components/theme/theme';
import type { useNavigate } from '@tanstack/react-router';
import type { NavContext } from '../navigation/pages';

export type PaletteAction = {
  id: string;
  label: string;
  description?: string;
  keywords?: string;
  run: () => void;
};

/** What the palette can do for this user, beyond opening pages and records. */
export const paletteActions = ({
  context: { access, user },
  workspace,
  workspaces,
  entityTypes,
  navigate,
  signOut
}: {
  context: NavContext;
  workspace: string;
  workspaces: readonly Workspace[];
  entityTypes: readonly EntityType[];
  navigate: ReturnType<typeof useNavigate>;
  signOut: () => void;
}): PaletteAction[] => {
  const canEdit = access !== undefined && authorizeSomewhere(access, 'data.edit');
  const canEditSchema = access !== undefined && authorize(access, 'schema.edit');

  return [
    ...(canEdit
      ? entityTypes.flatMap(({ id, label }) => [
          {
            id: `new:${id}`,
            label: t('search.new', { toLocaleLowerCase: label.toLocaleLowerCase() }),
            keywords: t('search.keywordsCreate'),
            run: () =>
              void navigate({
                to: '/$workspace/catalog/$entityTypeId/new',
                params: { workspace, entityTypeId: id }
              })
          },
          {
            id: `grid:${id}`,
            label: t('search.bulkEdit', { toLocaleLowerCase: label.toLocaleLowerCase() }),
            keywords: t('search.keywordsGrid'),
            run: () =>
              void navigate({
                to: '/$workspace/catalog/$entityTypeId/grid',
                params: { workspace, entityTypeId: id },
                search: {}
              })
          }
        ])
      : []),
    ...(canEditSchema
      ? [
          {
            id: 'new-attribute',
            label: t('common.newAttribute'),
            keywords: t('search.keywordsCreate'),
            run: () => void navigate({ to: '/$workspace/attributes/new', params: { workspace } })
          }
        ]
      : []),
    ...(user?.is_admin
      ? [
          {
            id: 'new-workspace',
            label: t('search.newWorkspace'),
            keywords: t('search.keywordsCreate'),
            run: () => void navigate({ to: '/workspaces/new' })
          }
        ]
      : []),
    ...workspaces
      .filter(other => other.id !== workspace)
      .map(other => ({
        id: `workspace:${other.id}`,
        label: t('search.switchTo', { other: other.name }),
        keywords: t('search.keywordsWorkspace'),
        run: () => void navigate({ to: '/$workspace', params: { workspace: other.id } })
      })),
    ...(['light', 'dark', 'system'] as const).map(theme => ({
      id: `theme:${theme}`,
      label: t(`search.useTheme_${theme}`),
      keywords: t('search.keywordsAppearance'),
      run: () => setThemePreference(theme)
    })),
    {
      id: 'sign-out',
      label: t('common.signOut'),
      keywords: t('search.keywordsSignOut'),
      run: signOut
    }
  ];
};
