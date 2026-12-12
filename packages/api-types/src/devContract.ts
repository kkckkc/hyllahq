import { oc } from '@orpc/contract';
import { access } from './accessMeta';
import { z } from 'zod';

const devUserSchema = z.object({
  id: z.string(),
  username: z.string(),
  display_name: z.string(),
  email: z.string().nullable(),
  is_admin: z.boolean(),
  is_active: z.boolean()
});

export type DevUser = z.infer<typeof devUserSchema>;

export const DEV_USER_SWITCHER_KEY_HEADER = 'x-dev-switcher-key';

const switcherHeaders = z.object({
  [DEV_USER_SWITCHER_KEY_HEADER]: z
    .string()
    .describe('Required developer key configured on the server')
    .optional()
});

/** Development-only tooling. The server verifies local access and the developer key. */
export const devContract = {
  dev: {
    config: oc
      .meta(access('public'))
      .route({ method: 'GET', path: '/dev/config' })
      .output(z.object({ userSwitcherEnabled: z.boolean() })),
    listUsers: oc
      .meta(access('public'))
      .route({ method: 'GET', path: '/dev/users', inputStructure: 'detailed' })
      .input(z.object({ headers: switcherHeaders.optional() }))
      .output(z.array(devUserSchema)),
    switchUser: oc
      .meta(access('public'))
      .route({ method: 'POST', path: '/dev/switch-user', inputStructure: 'detailed' })
      .input(
        z.object({
          headers: switcherHeaders.optional(),
          body: z.object({ userId: z.string().min(1) })
        })
      )
      .output(z.object({ ok: z.boolean() }))
  }
};
