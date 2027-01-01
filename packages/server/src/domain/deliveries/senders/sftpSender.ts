import { createHash } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import SftpClient from 'ssh2-sftp-client';
import { DeliveryError, scrubMessage } from '../deliveryErrors';
import { isPrivateAddress } from '../../../utils/safeFetch';
import { SFTP_DEFAULT_PORT } from '../deliveryConfig';
import type { DeliveryRequest, DeliverySender } from './deliverySender';

/** The part of the client a delivery uses, so that tests can replace it. */
export type SftpUploader = Pick<SftpClient, 'connect' | 'put' | 'rename' | 'end'>;

/** The fingerprint of a host key as `ssh-keygen -lf` prints it. */
export const fingerprintOf = (key: Buffer) =>
  `SHA256:${createHash('sha256').update(key).digest('base64').replace(/=+$/, '')}`;

const PRIVATE_KEY = /^\s*-----BEGIN [A-Z ]*PRIVATE KEY-----/;

// What the server answering means for a retry: these do not change by themselves
const PERMANENT_FAILURE = /authentication|permission denied|no such file|not a directory/i;

/**
 * The address to connect to. The name is resolved once, here, and checked, so that it cannot
 * resolve to a public address when checked and to a private one when connected to.
 */
const resolveHost = async (host: string, allowPrivateNetworks: boolean) => {
  const bare = host.replace(/^\[|\]$/g, '');
  const addresses =
    isIP(bare) === 0
      ? await lookup(bare, { all: true }).catch(error => {
          throw new DeliveryError(`The host could not be found: ${(error as Error).message}`);
        })
      : [{ address: bare }];
  if (!allowPrivateNetworks && addresses.some(entry => isPrivateAddress(entry.address))) {
    throw new DeliveryError('The host resolves to a private network address', true);
  }
  const [first] = addresses;
  if (first === undefined) throw new DeliveryError('The host could not be found');
  return first.address;
};

export const remotePathOf = (directory: string | undefined, name: string) =>
  directory === undefined || directory === '' ? name : `${directory.replace(/\/+$/, '')}/${name}`;

/** What a failure of the server means, with the secret taken out of its message. */
const sftpError = (error: unknown, secret: string, signal: AbortSignal, mismatch: boolean) => {
  if (error instanceof DeliveryError) return error;
  if (signal.aborted) return new DeliveryError('The delivery was stopped');
  if (mismatch) {
    return new DeliveryError(
      'The host key of the server is not the one the target was saved with',
      true
    );
  }
  const message = scrubMessage((error as Error).message ?? 'The upload failed', [secret]);
  return new DeliveryError(message, PERMANENT_FAILURE.test(message));
};

export type SftpConnection = Pick<DeliveryRequest, 'config' | 'secret' | 'network' | 'signal'>;

/**
 * Does something over an SFTP connection. The server is trusted only if its host key is the one
 * pinned in the target. The secret is a password, or a private key when it starts with a PEM header.
 */
export const withSftp = async <C extends Pick<SftpClient, 'connect' | 'end'>>(
  { config, secret, network, signal }: SftpConnection,
  client: C,
  use: () => Promise<void>
) => {
  const address = await resolveHost(config.host ?? '', network.allowPrivateNetworks);
  let hostKeyMismatch = false;
  const pinned = (config.host_key_sha256 ?? '').replace(/=+$/, '');
  const stop = () => void client.end().catch(() => undefined);
  signal.addEventListener('abort', stop, { once: true });
  try {
    await client.connect({
      host: address,
      port: config.port ?? SFTP_DEFAULT_PORT,
      username: config.username,
      ...(PRIVATE_KEY.test(secret) ? { privateKey: secret } : { password: secret }),
      readyTimeout: Math.max(network.timeoutMs, 10_000),
      hostVerifier: (key: Buffer) => {
        const matches = fingerprintOf(key) === pinned;
        hostKeyMismatch = !matches;
        return matches;
      }
    });
    await use();
  } catch (error) {
    throw sftpError(error, secret, signal, hostKeyMismatch);
  } finally {
    signal.removeEventListener('abort', stop);
    await client.end().catch(() => undefined);
  }
};

/**
 * Uploads the file over SFTP. It is written under a temporary name and renamed when complete, so
 * that nobody picks up half of it.
 */
export const createSftpSender =
  (createClient: () => SftpUploader = () => new SftpClient()): DeliverySender =>
  async request => {
    const client = createClient();
    const { config, file } = request;
    await withSftp(request, client, async () => {
      const target = remotePathOf(config.path, file.name);
      await client.put(file.bytes, `${target}.part`);
      await client.rename(`${target}.part`, target);
    });
  };

export const sendSftp = createSftpSender();
