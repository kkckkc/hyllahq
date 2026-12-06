import { oc } from '@orpc/contract';
import { z } from 'zod';
import { attributesContract } from './attributesContract';
import { authProtectedContract, authPublicContract } from './authContract';
import { jobsContract } from './jobsContract';
import { workspacesContract } from './workspacesContract';

export const healthContract = {
  health: oc.route({ method: 'GET', path: '/health' }).output(z.object({ status: z.literal('ok') }))
};

export const publicContract = { ...healthContract, ...authPublicContract };

export const protectedContract = {
  ...authProtectedContract,
  ...jobsContract,
  ...workspacesContract,
  ...attributesContract
};

export const contract = { ...publicContract, ...protectedContract };
