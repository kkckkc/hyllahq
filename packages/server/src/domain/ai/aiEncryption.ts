import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto';

// API keys of workspaces at rest: AES-256-GCM under a key derived from the installation's secret,
// as `v1:` and the base64 of the initialisation vector, the tag and the ciphertext
const ALGORITHM = 'aes-256-gcm';
const IV_LENGTH = 12;
const TAG_LENGTH = 16;
const PREFIX = 'v1:';

export type EncryptionSecret = { key: string; salt: string };

export class AiEncryptionError extends Error {}

const derived = new Map<string, Buffer>();

const keyOf = ({ key, salt }: EncryptionSecret) => {
  const id = JSON.stringify([key, salt]);
  const known = derived.get(id);
  if (known) return known;
  const value = scryptSync(key, salt, 32);
  derived.set(id, value);
  return value;
};

export const encryptSecret = (plaintext: string, secret: EncryptionSecret) => {
  const iv = randomBytes(IV_LENGTH);
  const cipher = createCipheriv(ALGORITHM, keyOf(secret), iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return `${PREFIX}${Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString('base64')}`;
};

export const decryptSecret = (stored: string, secret: EncryptionSecret) => {
  const invalid = () => new AiEncryptionError('The stored API key cannot be read');
  if (!stored.startsWith(PREFIX)) throw invalid();
  const bytes = Buffer.from(stored.slice(PREFIX.length), 'base64');
  if (bytes.length < IV_LENGTH + TAG_LENGTH) throw invalid();
  try {
    const decipher = createDecipheriv(ALGORITHM, keyOf(secret), bytes.subarray(0, IV_LENGTH), {
      authTagLength: TAG_LENGTH
    });
    decipher.setAuthTag(bytes.subarray(IV_LENGTH, IV_LENGTH + TAG_LENGTH));
    return Buffer.concat([
      decipher.update(bytes.subarray(IV_LENGTH + TAG_LENGTH)),
      decipher.final()
    ]).toString('utf8');
  } catch {
    throw invalid();
  }
};
