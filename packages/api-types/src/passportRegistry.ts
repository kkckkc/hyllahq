import { z } from 'zod';

/** The installations of the EU registry: `acceptance` is for tests, and its data has no legal effect. */
export const REGISTRY_ENVIRONMENTS = ['acceptance', 'production'] as const;
export type RegistryEnvironment = (typeof REGISTRY_ENVIRONMENTS)[number];

/** How a registration stands. `queued` and `submitted` are on their way; the others stay. */
export const REGISTRATION_STATUSES = [
  'queued',
  'submitted',
  'registered',
  'not_ready',
  'failed'
] as const;
export type RegistrationStatus = (typeof REGISTRATION_STATUSES)[number];

export const registrationStatusSchema = z
  .enum(REGISTRATION_STATUSES)
  .describe(
    'queued: waits to be checked and sent; submitted: with the registry; registered: has a registration id; not_ready: something is missing or wrong in the passport, so it was not sent; failed: the registry refused it'
  );

export const registrationProblemSchema = z.object({
  kind: z
    .enum(['missing', 'invalid', 'unpublished', 'registry'])
    .describe(
      'missing: the passport lacks the field; invalid: its value does not fit the EU format; unpublished: the channel has no passport of the battery; registry: what the registry says'
    ),
  field: z.string().nullable().describe('The label of the attribute, when it is about one'),
  message: z.string()
});
export type RegistrationProblem = z.infer<typeof registrationProblemSchema>;

export const registrationSchema = z.object({
  id: z.string(),
  record: z.string(),
  item: z.string().describe('The id of the serial item; it may have been deleted since'),
  serial: z.string(),
  environment: z.enum(REGISTRY_ENVIRONMENTS),
  status: registrationStatusSchema,
  identifier: z
    .string()
    .describe(
      'The unique product identifier. Once submitted it stays the same, whatever the link of the item becomes'
    ),
  registration_id: z.string().nullable().describe('The unique registration identifier of the EU'),
  problems: z.array(registrationProblemSchema),
  registered_at: z.string().nullable(),
  updated_at: z.string()
});
export type PassportRegistration = z.infer<typeof registrationSchema>;

const registryKeySchema = z.object({
  id: z.string().describe('The `kid`: the SHA-256 thumbprint of the public key'),
  public_key: z.string().describe('The public key in PEM, to add in the portal of the registry'),
  created_at: z.string()
});

export const registrySettingsSchema = z.object({
  channel: z.string(),
  environment: z.enum(REGISTRY_ENVIRONMENTS),
  registrant: z.string().describe('The name of the economic operator that registers'),
  client_id: z.string().nullable().describe('The client id of the service account'),
  key: registryKeySchema.nullable().describe('The key in use, which a connection test accepted'),
  next_key: registryKeySchema
    .nullable()
    .describe('A key that takes over once a connection test succeeds with it'),
  auto: z.boolean().describe('Whether batteries added from now on are registered by themselves'),
  connected_at: z.string().nullable().describe('When a connection test last succeeded'),
  connection_error: z
    .string()
    .nullable()
    .describe(
      'Why the registry denied access. Nothing is sent until a connection test succeeds again'
    ),
  counts: z
    .record(registrationStatusSchema, z.number().int())
    .describe('The registrations of the channel in the environment, per status')
});
export type RegistrySettings = z.infer<typeof registrySettingsSchema>;

export const registrySettingsInput = z.object({
  environment: z.enum(REGISTRY_ENVIRONMENTS),
  registrant: z.string().trim().min(1).max(500),
  client_id: z.string().trim().min(1).max(200).nullable().default(null),
  auto: z.boolean().default(false)
});
