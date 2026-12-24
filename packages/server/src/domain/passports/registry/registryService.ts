import { randomUUID } from 'node:crypto';
import type { RegistrationProblem } from '@hyllahq/api-types/passportRegistry';
import type { DatabaseAdapter } from '../../../db/database';
import { decryptSecret, type EncryptionSecret } from '../../ai/aiEncryption';
import type { LotDb } from '../../lots/db/lotsDatabase';
import type { ChannelPassportDb } from '../db/passportDatabase';
import type { PassportRegistryDb } from '../db/passportRegistryDatabase';
import { itemLinks } from '../itemLinks';
import { withBatches } from '../itemPassportService';
import { publishedRecord } from '../passportService';
import { createRegistryClient, RegistryError } from './registryClient';

/** What registering needs from the configuration of the installation. */
export type RegistryConfig = {
  publicAppUrl?: string | undefined;
  ai: { encryption?: EncryptionSecret | undefined };
  /** Replaces the hosts of the registry, for tests. */
  euRegistryUrl?: string | undefined;
};

/** Why passports of the channel cannot be registered at all, or null when they can. */
export const cannotRegister = (
  passport: ChannelPassportDb | null,
  registry: PassportRegistryDb | null,
  config: RegistryConfig
): string | null => {
  // The registry opens the identifiers, and takes them only with https
  if (!config.publicAppUrl?.startsWith('https://')) {
    return 'The installation has no public https address (PUBLIC_APP_URL), which the EU registry needs to open the passports';
  }
  if (config.ai.encryption === undefined) {
    return 'The installation has no AI_ENCRYPTION_KEY to keep the key for the EU registry with';
  }
  if (!passport?.public) return 'The passports of the channel are not public';
  if (!passport.serial_items) {
    return 'The channel has no passports of serial items, and the EU registers batteries one by one';
  }
  if (registry === null) return 'The channel has no settings for the EU registry';
  if (registry.client_id === null || registry.key_id === null) {
    return 'The channel is not connected to the EU registry; test the connection first';
  }
  if (registry.connection_error !== null) return registry.connection_error;
  return null;
};

/** A client that signs in with the key in use, or with the one that is to replace it. */
export const clientOf = (
  registry: PassportRegistryDb,
  config: RegistryConfig,
  { next = false, signal }: { next?: boolean; signal?: AbortSignal } = {}
) => {
  const keyId = next ? registry.next_key_id : registry.key_id;
  const secret = next ? registry.next_key_secret : registry.key_secret;
  if (registry.client_id === null || keyId === null || secret === null) {
    throw new RegistryError('The channel has no service account at the EU registry', 'access');
  }
  if (config.ai.encryption === undefined) {
    throw new RegistryError('The installation has no AI_ENCRYPTION_KEY', 'access');
  }
  let privateKey: string;
  try {
    privateKey = decryptSecret(secret, config.ai.encryption);
  } catch {
    throw new RegistryError('The stored key for the EU registry cannot be read', 'access');
  }
  return createRegistryClient({
    environment: registry.environment,
    clientId: registry.client_id,
    keyId,
    privateKey,
    url: config.euRegistryUrl,
    signal
  });
};

/** Queues serial items of one record, which the channel publishes. Returns how many were queued. */
export const queueItems = async (
  db: DatabaseAdapter,
  registry: PassportRegistryDb,
  passport: ChannelPassportDb,
  publicUrl: string,
  recordId: string,
  lots: readonly LotDb[]
) => {
  const { workspace_id, channel_code, environment } = registry;
  const items = await withBatches(db, workspace_id, lots);
  const links = await itemLinks(db, publicUrl, workspace_id, passport, recordId, items);
  const now = new Date();
  let queued = 0;
  for (const { id, serial, link } of links) {
    const added = await db.passportRegistry.queueRegistration({
      id: randomUUID(),
      workspace_id,
      channel_code,
      environment,
      record_id: recordId,
      item_id: id,
      serial,
      identifier: link,
      status: 'queued',
      registration_id: null,
      problems: [],
      submission_id: null,
      created_at: now,
      updated_at: now,
      registered_at: null
    });
    if (added) queued++;
  }
  return queued;
};

/** Those of the serial items whose record the channel publishes, by record. */
export const publishedItems = async (
  db: DatabaseAdapter,
  registry: PassportRegistryDb,
  lots: readonly LotDb[]
) => {
  const channel = await db.locales.getChannel(registry.workspace_id, registry.channel_code);
  const published = new Map<string, LotDb[]>();
  if (channel === null) return published;
  for (const [recordId, items] of Map.groupBy(lots, lot => lot.entity_id)) {
    if ((await publishedRecord(db, channel, recordId)) !== null) published.set(recordId, items);
  }
  return published;
};

export const registryProblem = (message: string): RegistrationProblem => ({
  kind: 'registry',
  field: null,
  message
});
