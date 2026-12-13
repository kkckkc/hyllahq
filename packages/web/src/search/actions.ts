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
            label: `New ${label.toLocaleLowerCase()}`,
            keywords: 'create add',
            run: () =>
              void navigate({
                to: '/$workspace/catalog/$entityTypeId/new',
                params: { workspace, entityTypeId: id }
              })
          },
          {
            id: `grid:${id}`,
            label: `Bulk edit ${label.toLocaleLowerCase()}`,
            keywords: 'grid spreadsheet',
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
            label: 'New attribute',
            keywords: 'create add',
            run: () => void navigate({ to: '/$workspace/attributes/new', params: { workspace } })
          }
        ]
      : []),
    ...(user?.is_admin
      ? [
          {
            id: 'new-workspace',
            label: 'New workspace',
            keywords: 'create add',
            run: () => void navigate({ to: '/workspaces/new' })
          }
        ]
      : []),
    ...workspaces
      .filter(other => other.id !== workspace)
      .map(other => ({
        id: `workspace:${other.id}`,
        label: `Switch to ${other.name}`,
        keywords: 'workspace',
        run: () => void navigate({ to: '/$workspace', params: { workspace: other.id } })
      })),
    ...(['light', 'dark', 'system'] as const).map(theme => ({
      id: `theme:${theme}`,
      label: `Use ${theme} theme`,
      keywords: 'appearance mode',
      run: () => setThemePreference(theme)
    })),
    { id: 'sign-out', label: 'Sign out', keywords: 'log out', run: signOut }
  ];
};
