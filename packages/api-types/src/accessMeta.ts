import type { Capability } from './permissions';

/**
 * Who may call a procedure, declared on the contract so that every procedure has an answer and
 * the server can refuse any that does not.
 * - `public`: anyone, signed in or not
 * - `authenticated`: any signed in user, or an API token
 * - `session`: a user signed in as a person; an API token is refused. For account operations
 * - `admin`: platform administrators
 * - `supplier`: a person who belongs to a supplier, for the supplier portal; an API token is refused
 * - `{ capability }`: users who hold it in the workspace of the path
 * - `{ capability, entity }`: as above, and for a capability a grant can be limited to a catalog,
 *   the user must also hold it for each record named by these input fields (a field that is
 *   not set is skipped). A user whose grant is limited gets 404 for records out of reach; one who
 *   can see a record but not change it gets 403.
 *   `locale` names the input field with the locale of a value (`*` for a locale-independent one), so
 *   that a grant limited to locales is held to it: a locale out of reach gets 403.
 *   `catalog` and `channel` name the input fields with the catalog and channel of that value, so
 *   that a grant limited to catalogs cannot change shared values or those of other catalogs.
 *   `attribute` names the input field with the id of the attribute of a value, so that a grant
 *   limited to attribute groups is held to it: an attribute out of reach gets 403.
 *   `session: true` also refuses API tokens, for what only a person may do with the capability.
 */
export type AccessSpec =
  | 'public'
  | 'authenticated'
  | 'session'
  | 'admin'
  | 'supplier'
  | {
      capability: Capability;
      entity?: readonly string[];
      locale?: string;
      catalog?: string;
      channel?: string;
      attribute?: string;
      session?: boolean;
      /**
       * The procedure proposes a change or works on a proposal, so a user the change policy makes
       * propose may still call it. Without it, `data.edit` procedures refuse them.
       */
      proposes?: boolean;
    };

export type AccessMeta = { access?: AccessSpec };

/** The meta to put on a contract procedure: `oc.meta(access('admin'))`. */
export const access = (spec: AccessSpec): AccessMeta => ({ access: spec });
