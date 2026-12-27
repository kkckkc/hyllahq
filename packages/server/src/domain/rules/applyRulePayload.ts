import { ruleCodeSchema } from '@hyllahq/api-types/rulesContract';
import { z } from 'zod';

/** What the job that brings records in line with a rule is given, apart from the job itself. */
export const applyRulePayloadSchema = z.object({ code: ruleCodeSchema });
