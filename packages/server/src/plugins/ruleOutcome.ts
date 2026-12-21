import { z } from 'zod';

/**
 * What `derive` of a bundle returns: the value of the target, or none to remove it. The host
 * checks the value as it checks any other, when it writes it.
 */
export const ruleResultSchema = z.object({ value: z.unknown().optional() }).strict();
