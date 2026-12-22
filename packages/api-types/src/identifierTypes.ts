import { z } from 'zod';
import { isValidGtin } from './validation';

/** The code of an identifier type is the `system` of the identifiers of that type. */
export const IDENTIFIER_TYPE_CODE = /^[a-z0-9_-]{1,64}$/;

export const identifierTypeCodeSchema = z
  .string()
  .regex(
    IDENTIFIER_TYPE_CODE,
    'Use at most 64 lower case letters, digits, underscores and hyphens'
  );

export const identifierFormats = ['text', 'digits', 'gtin'] as const;
export const identifierFormatSchema = z
  .enum(identifierFormats)
  .describe('What an identifier must look like: any text, digits only, or a GTIN');

export const identifierTypeSchema = z.object({
  code: identifierTypeCodeSchema.describe('The system the identifiers belong to, e.g. erp or gtin'),
  label: z.string().min(1).max(200),
  format: identifierFormatSchema
});

/** What identifies the records of an entity type to people, instead of their technical id. */
export const primaryIdentifierSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('attribute'),
    attribute_id: z
      .string()
      .describe('A unique text attribute without locales or channels that applies to the type')
  }),
  z.object({
    kind: z.literal('identifier_type'),
    code: identifierTypeCodeSchema.describe('An identifier type of the entity type')
  })
]);

export type PrimaryIdentifier = z.infer<typeof primaryIdentifierSchema>;

/**
 * Whether the values of an attribute can identify records: one text per record, with duplicates
 * refused rather than only flagged.
 */
export const canBePrimaryIdentifier = (attribute: {
  type: string;
  config: unknown;
  localizable: boolean;
  scopable: boolean;
  archived: boolean;
}) => {
  const config = attribute.config as { unique?: boolean; severity?: string } | null;
  return (
    attribute.type === 'text' &&
    !attribute.localizable &&
    !attribute.scopable &&
    !attribute.archived &&
    config?.unique === true &&
    config.severity !== 'warning'
  );
};

export type IdentifierFormat = z.infer<typeof identifierFormatSchema>;
export type IdentifierType = z.infer<typeof identifierTypeSchema>;

export const matchesIdentifierFormat = (format: IdentifierFormat, value: string) => {
  if (format === 'digits') return /^[0-9]+$/.test(value);
  if (format === 'gtin') return isValidGtin(value);
  return true;
};
