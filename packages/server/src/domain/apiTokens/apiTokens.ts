import { createHash, randomBytes } from 'node:crypto';
import { API_TOKEN_PREFIX } from '@hyllahq/api-types/apiTokensContract';
import type { Access, Capability, Grant } from '@hyllahq/api-types/permissions';

/** How much of the secret is kept in the clear, to tell tokens apart. */
const DISPLAY_LENGTH = API_TOKEN_PREFIX.length + 6;

/** Tokens are random, so a fast hash is enough and lets a request find its token by the hash. */
export const hashApiToken = (secret: string) => createHash('sha256').update(secret).digest('hex');

export const isApiToken = (secret: string) => secret.startsWith(API_TOKEN_PREFIX);

export const generateApiToken = () => {
  const secret = `${API_TOKEN_PREFIX}${randomBytes(32).toString('base64url')}`;
  return {
    secret,
    hash: hashApiToken(secret),
    prefix: secret.slice(0, DISPLAY_LENGTH)
  };
};

/** The codes two limits allow together; `undefined` is no limit. */
const combineScopes = (a: readonly string[] | undefined, b: readonly string[] | undefined) => {
  if (a === undefined) return b;
  if (b === undefined) return a;
  return a.filter(catalog => b.includes(catalog));
};

/**
 * What a token may do: its own grant, narrowed to what its owner may do now. A token never gets
 * more than the user, so losing access takes it from their tokens too, and it is never an
 * administrator.
 */
export const narrowToOwner = (token: Grant, owner: Access): Access => {
  const grants: Grant[] = [];
  const ownerGrants: readonly Grant[] = owner.isAdmin
    ? [{ capabilities: token.capabilities }]
    : owner.grants;
  for (const held of ownerGrants) {
    const capabilities = token.capabilities.filter(capability =>
      held.capabilities.includes(capability)
    );
    if (capabilities.length === 0) continue;
    const catalogs = combineScopes(token.scope?.catalogs, held.scope?.catalogs);
    const locales = combineScopes(token.scope?.locales, held.scope?.locales);
    const attributeGroups = combineScopes(
      token.scope?.attributeGroups,
      held.scope?.attributeGroups
    );
    // The limits have nothing in common, so the grant reaches nothing
    if (catalogs?.length === 0 || locales?.length === 0 || attributeGroups?.length === 0) continue;
    const scope = {
      ...(catalogs === undefined ? {} : { catalogs }),
      ...(locales === undefined ? {} : { locales }),
      ...(attributeGroups === undefined ? {} : { attributeGroups })
    };
    grants.push({
      capabilities,
      ...(Object.keys(scope).length > 0 ? { scope } : {})
    });
  }
  return { isAdmin: false, grants };
};

/**
 * The capabilities a grant asks for that its owner would not give it, given what the owner may
 * give: their access narrowed to the request. Used for tokens and webhooks.
 */
export const beyondOwner = (requested: Grant, owned: Access) =>
  requested.capabilities.filter((capability: Capability) => {
    const holding = owned.grants.filter(grant => grant.capabilities.includes(capability));
    // Every combination of catalog, locale and attribute group asked for must be reached by some
    // grant. A dimension left out asks for all of it, which only a grant without that limit gives.
    const ALL = undefined;
    const catalogs = requested.scope?.catalogs ?? [ALL];
    const locales = requested.scope?.locales ?? [ALL];
    const groups = requested.scope?.attributeGroups ?? [ALL];
    const reaches = (limit: readonly string[] | undefined, code: string | undefined) =>
      limit === undefined || (code !== undefined && limit.includes(code));
    return !catalogs.every(catalog =>
      locales.every(locale =>
        groups.every(group =>
          holding.some(
            grant =>
              reaches(grant.scope?.catalogs, catalog) &&
              reaches(grant.scope?.locales, locale) &&
              reaches(grant.scope?.attributeGroups, group)
          )
        )
      )
    );
  });
