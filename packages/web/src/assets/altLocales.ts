import { localesAnywhere } from '@hyllahq/api-types/permissions';
import { useQuery } from '@tanstack/react-query';
import { useAccess } from '../auth/workspaceAccess';
import { localesQuery } from '../locales/localeQueries';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { setContentContext, useContentContext } from '../catalog/contentContextPreferences';

/**
 * The locales the user can read alt text in, and the one being worked in: the locale picked last
 * on any screen, if it is among them. Null while the access is not known.
 */
export const useAltLocales = () => {
  const workspace = useWorkspaceId();
  const access = useAccess();
  const locales = useQuery(localesQuery(workspace));
  const sticky = useContentContext();
  if (access === undefined) return null;
  const readable = localesAnywhere(access, 'data.view');
  const editable = localesAnywhere(access, 'data.edit');
  const list = (locales.data ?? []).filter(
    ({ code, enabled }) => enabled && (readable === 'all' || readable.includes(code))
  );
  const codes = list.map(locale => locale.code);
  const current =
    sticky.locale !== undefined && codes.includes(sticky.locale)
      ? sticky.locale
      : (codes[0] ?? null);
  return {
    locales: list,
    codes,
    current,
    pick: (code: string) => setContentContext({ locale: code }),
    canEdit: (code: string) => editable === 'all' || editable.includes(code)
  };
};
