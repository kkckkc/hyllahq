import { oc } from '@orpc/contract';
import { z } from 'zod';
import { authProtectedContract, authPublicContract } from './authContract';

export const healthContract = {
  health: oc.route({ method: 'GET', path: '/health' }).output(z.object({ status: z.literal('ok') }))
};

export const publicContract = { ...healthContract, ...authPublicContract };

export const contract = { ...publicContract, ...authProtectedContract };
