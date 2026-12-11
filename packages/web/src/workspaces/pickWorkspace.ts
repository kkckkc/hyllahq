const STORAGE_KEY = 'hyllahq.workspace';

/** The workspace the user worked in last on this device, so that it opens again. */
export const lastWorkspace = {
  get: (): string | undefined => {
    try {
      return localStorage.getItem(STORAGE_KEY) ?? undefined;
    } catch {
      return undefined;
    }
  },
  set: (id: string) => {
    try {
      localStorage.setItem(STORAGE_KEY, id);
    } catch {
      // Private browsing may refuse; the user just chooses again
    }
  }
};

/**
 * The workspace to open when the user comes to the app without one in the URL: the last one if
 * they can still use it, else the first in the list. Undefined when they have none.
 */
export const pickWorkspace = (
  workspaces: readonly { id: string }[],
  last: string | undefined
): string | undefined => {
  if (last !== undefined && workspaces.some(workspace => workspace.id === last)) return last;
  return workspaces[0]?.id;
};

/**
 * A workspace id made from its name: lower case letters, digits and single hyphens, at most 40
 * characters, as `workspaceIdSchema` allows. Letters with accents lose them.
 */
export const workspaceIdFromName = (name: string) =>
  name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, 40)
    .replace(/^-+|-+$/g, '');
