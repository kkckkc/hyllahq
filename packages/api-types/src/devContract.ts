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

/** Development-only tooling. Everything except `config` is forbidden unless the server enables it. */
export const devContract = {
  dev: {
    config: oc
      .meta(access('public'))
      .route({ method: 'GET', path: '/dev/config' })
      .output(z.object({ userSwitcherEnabled: z.boolean() })),
    listUsers: oc
      .meta(access('public'))
      .route({ method: 'GET', path: '/dev/users' })
      .output(z.array(devUserSchema)),
    switchUser: oc
      .meta(access('public'))
      .route({ method: 'POST', path: '/dev/switch-user' })
      .input(z.object({ userId: z.string().min(1) }))
      .output(z.object({ ok: z.boolean() }))
  }
};
