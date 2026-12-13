import { passwordProblem, unmetPasswordRules } from '@hyllahq/api-types/passwordPolicy';
import { ORPCError } from '@orpc/server';

/** The rules of a new password that depend on whose it is; the contract checks the others. */
export const requireAcceptablePassword = (
  password: string,
  owner: { username: string; display_name?: string; email: string | null }
) => {
  const unmet = unmetPasswordRules(password, [owner.username, owner.display_name, owner.email]);
  if (unmet.length > 0) throw new ORPCError('BAD_REQUEST', { message: passwordProblem(unmet) });
};
