import { oc } from '@orpc/contract';
import { z } from 'zod';
import { attributesContract } from './attributesContract';
import { authProtectedContract, authPublicContract } from './authContract';
import { entitiesContract } from './entitiesContract';
import { externalIdentifiersContract } from './externalIdentifiersContract';
import { entityTypesContract } from './entityTypesContract';
import { jobsContract } from './jobsContract';
import { valuesContract } from './valuesContract';
import { workspacesContract } from './workspacesContract';

export const healthContract = {
  health: oc.route({ method: 'GET', path: '/health' }).output(z.object({ status: z.literal('ok') }))
};

export const publicContract = { ...healthContract, ...authPublicContract };

export const protectedContract = {
  ...authProtectedContract,
  ...jobsContract,
  ...workspacesContract,
  ...attributesContract,
  ...entityTypesContract,
  ...entitiesContract,
  ...valuesContract,
  ...externalIdentifiersContract
};

export const contract = { ...publicContract, ...protectedContract };
