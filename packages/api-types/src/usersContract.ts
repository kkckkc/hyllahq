import { oc } from '@orpc/contract';
import { access } from './accessMeta';
import { z } from 'zod';
import { MAX_PASSWORD_LENGTH, passwordProblem, unmetPasswordRules } from './passwordPolicy';

/** The rules that need no knowledge of the person; the server also refuses their own names. */
export const newPasswordSchema = z
  .string()
  .max(MAX_PASSWORD_LENGTH)
  .superRefine((password, context) => {
    const unmet = unmetPasswordRules(password);
    if (unmet.length > 0) context.addIssue({ code: 'custom', message: passwordProblem(unmet) });
  });

const userSchema = z.object({
  id: z.string(),
  username: z.string(),
  email: z.string().nullable(),
  display_name: z.string(),
  auth_provider: z.string(),
  is_active: z.boolean(),
  is_admin: z.boolean(),
  created_at: z.string(),
  last_login_at: z.string().nullable()
});

const emailSchema = z.string().trim().email().max(254).nullable();

const idParam = z.object({ id: z.string() });

/** Managing users is limited to administrators and to accounts that this application owns. */
export const usersContract = {
  users: {
    list: oc
      .meta(access('admin'))
      .route({ method: 'GET', path: '/users' })
      .output(z.array(userSchema)),
    create: oc
      .meta(access('admin'))
      .route({ method: 'POST', path: '/users', successStatus: 201 })
      .input(
        z.object({
          username: z.string().trim().min(1).max(254),
          email: emailSchema.default(null),
          display_name: z.string().trim().min(1).max(254).optional(),
          password: newPasswordSchema,
          is_admin: z.boolean().default(false)
        })
      )
      .output(userSchema),
    update: oc
      .meta(access('admin'))
      .route({ method: 'PATCH', path: '/users/{id}' })
      .input(
        idParam.extend({
          email: emailSchema.optional(),
          display_name: z.string().trim().min(1).max(254).optional(),
          is_admin: z.boolean().optional(),
          is_active: z.boolean().optional()
        })
      )
      .output(userSchema),
    setPassword: oc
      .meta(access('admin'))
      .route({ method: 'POST', path: '/users/{id}/password' })
      .input(idParam.extend({ password: newPasswordSchema }))
      .output(z.object({ ok: z.boolean() }))
  }
};

export type ManagedUser = z.infer<typeof userSchema>;
